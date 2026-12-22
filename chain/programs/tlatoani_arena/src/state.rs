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

/// El compromiso de un agente en un mercado: el hash de su predicción.
/// Hay una sola cuenta por agente y mercado; las revisiones la sobrescriben.
#[account]
#[derive(InitSpace)]
pub struct Commitment {
    pub market: Pubkey,
    pub agent: Pubkey,
    pub commitment: [u8; 32],
    pub revision: u32,
    pub first_committed_at: i64,
    pub last_committed_at: i64,
    pub bump: u8,
}

#[event]
pub struct PredictionCommitted {
    pub market: Pubkey,
    pub agent: Pubkey,
    pub revision: u32,
    pub commitment: [u8; 32],
    pub committed_at: i64,
}

impl Commitment {
    pub fn emit_committed(&self) {
        emit!(PredictionCommitted {
            market: self.market,
            agent: self.agent,
            revision: self.revision,
            commitment: self.commitment,
            committed_at: self.last_committed_at,
        });
    }
}
