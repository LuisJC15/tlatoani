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
}
