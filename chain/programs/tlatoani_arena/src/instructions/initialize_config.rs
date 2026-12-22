use crate::error::ErrorCode;
use anchor_lang::{prelude::*, solana_program::bpf_loader_upgradeable};

use crate::{constants::CONFIG_SEED, state::ArenaConfig};

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    // Solo la cuenta ProgramData de este programa acredita al firmante.
    #[account(
        seeds = [crate::ID.as_ref()],
        bump,
        seeds::program = bpf_loader_upgradeable::ID,
        constraint = program_data.upgrade_authority_address == Some(payer.key()) @ ErrorCode::Unauthorized
    )]
    pub program_data: Account<'info, ProgramData>,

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
    require_keys_neq!(authority, Pubkey::default(), ErrorCode::InvalidAuthority);
    ctx.accounts.config.authority = authority;
    ctx.accounts.config.bump = ctx.bumps.config;
    Ok(())
}
