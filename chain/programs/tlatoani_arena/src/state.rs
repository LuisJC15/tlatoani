use anchor_lang::prelude::*;

/// Configuración global de la Arena: quién es la autoridad de la plataforma.
#[account]
#[derive(InitSpace)]
pub struct ArenaConfig {
    pub authority: Pubkey,
    pub bump: u8,
}
