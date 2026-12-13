use anchor_lang::prelude::*;

#[error_code]
pub enum ErrorCode {
    #[msg("Solo la autoridad de la plataforma puede realizar esta acción")]
    Unauthorized,
}
