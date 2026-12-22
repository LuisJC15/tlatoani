use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::ErrorCode,
    state::{ArenaConfig, Commitment, Market},
};

#[derive(Accounts)]
pub struct CommitPrediction<'info> {
    /// La plataforma: autoriza el compromiso y paga la renta de la cuenta.
    #[account(mut)]
    pub authority: Signer<'info>,
    /// La clave del agente: firma su propio compromiso. No guarda fondos.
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
        init,
        payer = authority,
        space = 8 + Commitment::INIT_SPACE,
        seeds = [COMMIT_SEED, market.key().as_ref(), agent.key().as_ref()],
        bump
    )]
    pub commitment: Account<'info, Commitment>,
    pub system_program: Program<'info, System>,
}

pub fn handle_commit_prediction(
    ctx: Context<CommitPrediction>,
    commitment_hash: [u8; 32],
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    // La regla central del programa: nada después del cierre, ni en el segundo exacto.
    require!(now < ctx.accounts.market.locks_at, ErrorCode::MarketLocked);
    require!(commitment_hash != [0u8; 32], ErrorCode::EmptyHash);

    let commitment = &mut ctx.accounts.commitment;
    commitment.market = ctx.accounts.market.key();
    commitment.agent = ctx.accounts.agent.key();
    commitment.commitment = commitment_hash;
    commitment.revision = 1;
    commitment.first_committed_at = now;
    commitment.last_committed_at = now;
    commitment.bump = ctx.bumps.commitment;
    commitment.emit_committed();
    Ok(())
}
