use anchor_lang::prelude::*;

#[error_code]
pub enum ErrorCode {
    #[msg("Solo la autoridad de la plataforma puede realizar esta acción")]
    Unauthorized,
    #[msg("El cierre debe ser posterior a la hora actual")]
    InvalidLockTime,
    #[msg("El cierre no puede ser posterior al momento de observación")]
    InvalidObserveTime,
    #[msg("El hash no puede ser todo ceros")]
    EmptyHash,
    #[msg("El mercado ya cerró: no se aceptan más predicciones")]
    MarketLocked,
    #[msg("La revisión debe ser la siguiente a la registrada")]
    InvalidRevision,
    #[msg("La autoridad y el agente deben usar claves distintas")]
    SameSigner,
    #[msg("La autoridad no puede ser la clave nula")]
    InvalidAuthority,
}
