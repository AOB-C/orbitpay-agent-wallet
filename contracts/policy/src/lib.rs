//! OrbitPay on-chain budget policy (Soroban).
//!
//! The JS policy engine is a fast pre-check; this contract is the source of
//! truth. Caps, the provider allowlist and daily spend live on-chain, so the
//! budget survives agent-host restarts and a prompt-injected agent cannot
//! raise its own caps. Note: `authorize` is not cryptographically bound to
//! the subsequent payment transaction, so a fully compromised host holding
//! the agent key could still redirect an authorized amount — see README
//! limitations. Amounts are stroops (1 XLM = 10^7).
#![no_std]
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, symbol_short, Address, Env, Symbol,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum PolicyError {
    NotAllowlisted = 1,
    PerCallCap = 2,
    DailyCap = 3,
    AssetNotAllowed = 4,
    BadAmount = 5,
    NotInitialized = 6,
}

#[contracttype]
#[derive(Clone)]
pub struct Cap {
    pub daily: i128,
    pub per_call: i128,
}

#[contracttype]
pub enum DataKey {
    Admin,
    Agent,
    Cap(Symbol),
    Allowed(Address),
    Spent(Symbol, u64), // (asset, day index = ledger timestamp / 86400)
}

const DAY: u64 = 86_400;
const TTL_THRESHOLD: u32 = 17_280; // ~1 day of ledgers
const TTL_EXTEND: u32 = 518_400; // ~30 days

#[contract]
pub struct OrbitPolicy;

#[contractimpl]
impl OrbitPolicy {
    pub fn __constructor(env: Env, admin: Address, agent: Address) {
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Agent, &agent);
        env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
    }

    fn admin(env: &Env) -> Address {
        env.storage().instance().get(&DataKey::Admin).unwrap()
    }

    /// Set per-asset caps (stroops). Admin only.
    pub fn set_cap(env: Env, asset: Symbol, daily: i128, per_call: i128) {
        Self::admin(&env).require_auth();
        assert!(daily > 0 && per_call > 0 && per_call <= daily);
        env.storage()
            .persistent()
            .set(&DataKey::Cap(asset), &Cap { daily, per_call });
    }

    pub fn allow(env: Env, provider: Address) {
        Self::admin(&env).require_auth();
        env.storage()
            .persistent()
            .set(&DataKey::Allowed(provider), &true);
    }

    pub fn deny(env: Env, provider: Address) {
        Self::admin(&env).require_auth();
        env.storage()
            .persistent()
            .remove(&DataKey::Allowed(provider));
    }

    pub fn is_allowed(env: Env, provider: Address) -> bool {
        env.storage()
            .persistent()
            .get(&DataKey::Allowed(provider))
            .unwrap_or(false)
    }

    pub fn get_cap(env: Env, asset: Symbol) -> Option<Cap> {
        env.storage().persistent().get(&DataKey::Cap(asset))
    }

    fn day(env: &Env) -> u64 {
        env.ledger().timestamp() / DAY
    }

    pub fn spent(env: Env, asset: Symbol) -> i128 {
        env.storage()
            .persistent()
            .get(&DataKey::Spent(asset, Self::day(&env)))
            .unwrap_or(0)
    }

    pub fn remaining(env: Env, asset: Symbol) -> i128 {
        match Self::get_cap(env.clone(), asset.clone()) {
            Some(cap) => cap.daily - Self::spent(env, asset),
            None => 0,
        }
    }

    /// Atomically check the budget and record spend. Only the agent may call.
    /// Returns the remaining daily budget (stroops) after this authorization.
    /// On error nothing is recorded and the caller must not pay.
    pub fn authorize(
        env: Env,
        provider: Address,
        asset: Symbol,
        amount: i128,
        task: Symbol,
    ) -> Result<i128, PolicyError> {
        let agent: Address = env
            .storage()
            .instance()
            .get(&DataKey::Agent)
            .ok_or(PolicyError::NotInitialized)?;
        agent.require_auth();
        if amount <= 0 {
            return Err(PolicyError::BadAmount);
        }
        let cap = Self::get_cap(env.clone(), asset.clone())
            .ok_or(PolicyError::AssetNotAllowed)?;
        if !Self::is_allowed(env.clone(), provider.clone()) {
            return Err(PolicyError::NotAllowlisted);
        }
        if amount > cap.per_call {
            return Err(PolicyError::PerCallCap);
        }
        let spent = Self::spent(env.clone(), asset.clone());
        if spent + amount > cap.daily {
            return Err(PolicyError::DailyCap);
        }
        let key = DataKey::Spent(asset.clone(), Self::day(&env));
        env.storage().persistent().set(&key, &(spent + amount));
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
        env.events()
            .publish((symbol_short!("authorize"), asset, task), amount);
        Ok(cap.daily - spent - amount)
    }

    /// Release a reservation whose payment failed after `authorize`, so a
    /// failed payment does not consume the day's budget. Agent only; the
    /// wallet calls this internally on its payment-failure path — it is not
    /// part of the agent-facing API. Same-day only, never below zero.
    /// Returns remaining daily budget (stroops) after the release.
    pub fn release(
        env: Env,
        asset: Symbol,
        amount: i128,
        task: Symbol,
    ) -> Result<i128, PolicyError> {
        let agent: Address = env
            .storage()
            .instance()
            .get(&DataKey::Agent)
            .ok_or(PolicyError::NotInitialized)?;
        agent.require_auth();
        if amount <= 0 {
            return Err(PolicyError::BadAmount);
        }
        let cap = Self::get_cap(env.clone(), asset.clone())
            .ok_or(PolicyError::AssetNotAllowed)?;
        let spent = Self::spent(env.clone(), asset.clone());
        let new_spent = if amount >= spent { 0 } else { spent - amount };
        let key = DataKey::Spent(asset.clone(), Self::day(&env));
        env.storage().persistent().set(&key, &new_spent);
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
        env.events()
            .publish((symbol_short!("release"), asset, task), amount);
        Ok(cap.daily - new_spent)
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::testutils::Address as _;

    #[test]
    fn caps_allowlist_and_daily_spend() {
        let env = Env::default();
        env.mock_all_auths();
        let admin = Address::generate(&env);
        let agent = Address::generate(&env);
        let provider = Address::generate(&env);
        let rogue = Address::generate(&env);
        let id = env.register(OrbitPolicy, (admin.clone(), agent.clone()));
        let client = OrbitPolicyClient::new(&env, &id);
        let xlm = symbol_short!("XLM");
        client.set_cap(&xlm, &10_000_000, &4_000_000); // 1.0 / 0.4 XLM
        client.allow(&provider);
        assert_eq!(client.authorize(&provider, &xlm, &2_500_000, &symbol_short!("t1")), 7_500_000);
        assert_eq!(
            client.try_authorize(&rogue, &xlm, &100_000, &symbol_short!("t2")),
            Err(Ok(PolicyError::NotAllowlisted))
        );
        assert_eq!(
            client.try_authorize(&provider, &xlm, &9_000_000, &symbol_short!("t3")),
            Err(Ok(PolicyError::PerCallCap))
        );
        client.authorize(&provider, &xlm, &4_000_000, &symbol_short!("t4"));
        client.authorize(&provider, &xlm, &2_500_000, &symbol_short!("t5"));
        assert_eq!(
            client.try_authorize(&provider, &xlm, &2_500_000, &symbol_short!("t6")),
            Err(Ok(PolicyError::DailyCap))
        );
        assert_eq!(client.spent(&xlm), 9_000_000);
        assert_eq!(client.remaining(&xlm), 1_000_000);
        // Failed payment releases its reservation: budget comes back.
        assert_eq!(client.release(&xlm, &2_500_000, &symbol_short!("t5")), 3_500_000);
        assert_eq!(client.spent(&xlm), 6_500_000);
        // Over-release floors at zero spent, never negative.
        client.release(&xlm, &99_000_000, &symbol_short!("t7"));
        assert_eq!(client.spent(&xlm), 0);
    }
}
