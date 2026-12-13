use anchor_lang::prelude::*;

/// Configuración global de la Arena: quién es la autoridad de la plataforma.
#[account]
#[derive(InitSpace)]
pub struct ArenaConfig {
    pub authority: Pubkey,
    pub bump: u8,
}

/// Un mercado: cuándo cierran las predicciones y el hash de cómo se resolverá.
/// Los tiempos son segundos Unix.
#[account]
#[derive(InitSpace)]
pub struct Market {
    pub market_id: [u8; 16],
    pub locks_at: i64,
    pub observe_at: i64,
    pub spec_hash: [u8; 32],
    pub created_at: i64,
    pub bump: u8,
}
