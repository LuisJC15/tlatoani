use anchor_lang::prelude::*;

use crate::{constants::CONFIG_SEED, state::ArenaConfig};

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        init,
        payer = payer,
        space = 8 + ArenaConfig::INIT_SPACE,
        seeds = [CONFIG_SEED],
        bump
    )]
    pub config: Account<'info, ArenaConfig>,

    pub system_program: Program<'info, System>,
}

pub fn handle_initialize_config(ctx: Context<InitializeConfig>, authority: Pubkey) -> Result<()> {
    ctx.accounts.config.authority = authority;
    ctx.accounts.config.bump = ctx.bumps.config;
    Ok(())
}
