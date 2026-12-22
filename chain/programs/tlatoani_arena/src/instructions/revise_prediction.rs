use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::ErrorCode,
    state::{ArenaConfig, Commitment, Market},
};

#[derive(Accounts)]
pub struct RevisePrediction<'info> {
    pub authority: Signer<'info>,
    #[account(constraint = agent.key() != authority.key() @ ErrorCode::SameSigner)]
    pub agent: Signer<'info>,
    #[account(
        seeds = [CONFIG_SEED],
        bump = config.bump,
        has_one = authority @ ErrorCode::Unauthorized
    )]
    pub config: Account<'info, ArenaConfig>,
    #[account(
        seeds = [MARKET_SEED, market.market_id.as_ref()],
        bump = market.bump
    )]
    pub market: Account<'info, Market>,
    #[account(
        mut,
        seeds = [COMMIT_SEED, market.key().as_ref(), agent.key().as_ref()],
        bump = commitment.bump
    )]
    pub commitment: Account<'info, Commitment>,
}

pub fn handle_revise_prediction(
    ctx: Context<RevisePrediction>,
    commitment_hash: [u8; 32],
    revision: u32,
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    require!(now < ctx.accounts.market.locks_at, ErrorCode::MarketLocked);
    require!(commitment_hash != [0; 32], ErrorCode::EmptyHash);

    let commitment = &mut ctx.accounts.commitment;
    require!(
        commitment.revision.checked_add(1) == Some(revision),
        ErrorCode::InvalidRevision
    );

    commitment.commitment = commitment_hash;
    commitment.revision = revision;
    commitment.last_committed_at = now;
    commitment.emit_committed();
    Ok(())
}
