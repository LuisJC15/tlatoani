use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::ErrorCode,
    state::{ArenaConfig, Market},
};

#[derive(Accounts)]
#[instruction(market_id: [u8; 16])]
pub struct CreateMarket<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        seeds = [CONFIG_SEED],
        bump = config.bump,
        has_one = authority @ ErrorCode::Unauthorized
    )]
    pub config: Account<'info, ArenaConfig>,
    #[account(
        init,
        payer = authority,
        space = 8 + Market::INIT_SPACE,
        seeds = [MARKET_SEED, market_id.as_ref()],
        bump
    )]
    pub market: Account<'info, Market>,
    pub system_program: Program<'info, System>,
}

pub fn handle_create_market(
    ctx: Context<CreateMarket>,
    market_id: [u8; 16],
    locks_at: i64,
    observe_at: i64,
    spec_hash: [u8; 32],
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    require!(locks_at > now, ErrorCode::InvalidLockTime);
    require!(locks_at <= observe_at, ErrorCode::InvalidObserveTime);
    require!(spec_hash != [0u8; 32], ErrorCode::EmptyHash);

    let market = &mut ctx.accounts.market;
    market.market_id = market_id;
    market.locks_at = locks_at;
    market.observe_at = observe_at;
    market.spec_hash = spec_hash;
    market.created_at = now;
    market.bump = ctx.bumps.market;
    emit!(MarketCreated {
        market: market.key(),
        market_id,
        locks_at,
        observe_at,
        spec_hash,
    });
    Ok(())
}

#[event]
pub struct MarketCreated {
    pub market: Pubkey,
    pub market_id: [u8; 16],
    pub locks_at: i64,
    pub observe_at: i64,
    pub spec_hash: [u8; 32],
}
