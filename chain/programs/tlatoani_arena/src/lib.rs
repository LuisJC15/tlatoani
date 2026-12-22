pub mod constants;
pub mod error;
pub mod instructions;
pub mod state;

use anchor_lang::prelude::*;

pub use constants::*;
pub use instructions::*;
pub use state::*;

declare_id!("8PaMFQ3jFkVAmeB2cddw7TXxjB6oEk5e64A7xw31KCX9");

#[program]
pub mod tlatoani_arena {
    use super::*;

    pub fn initialize_config(ctx: Context<InitializeConfig>, authority: Pubkey) -> Result<()> {
        crate::instructions::initialize_config::handle_initialize_config(ctx, authority)
    }

    pub fn create_market(
        ctx: Context<CreateMarket>,
        market_id: [u8; 16],
        locks_at: i64,
        observe_at: i64,
        spec_hash: [u8; 32],
    ) -> Result<()> {
        crate::instructions::create_market::handle_create_market(
            ctx, market_id, locks_at, observe_at, spec_hash,
        )
    }

    pub fn commit_prediction(
        ctx: Context<CommitPrediction>,
        commitment_hash: [u8; 32],
    ) -> Result<()> {
        crate::instructions::commit_prediction::handle_commit_prediction(ctx, commitment_hash)
    }

    pub fn revise_prediction(
        ctx: Context<RevisePrediction>,
        commitment_hash: [u8; 32],
        revision: u32,
    ) -> Result<()> {
        crate::instructions::revise_prediction::handle_revise_prediction(
            ctx,
            commitment_hash,
            revision,
        )
    }
}
