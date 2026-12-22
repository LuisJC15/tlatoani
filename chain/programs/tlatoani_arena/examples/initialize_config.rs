//! Prepara una sola inicialización con la autoridad de actualización como
//! pagador y autoridad de la Arena. No envía la transacción.
use {
    anchor_lang::{
        prelude::Pubkey,
        solana_program::{bpf_loader_upgradeable, instruction::Instruction, system_program},
        InstructionData, ToAccountMetas,
    },
    base64::{engine::general_purpose::STANDARD, Engine},
    solana_keypair::read_keypair_file,
    solana_message::{Message, VersionedMessage},
    solana_signer::Signer,
    solana_transaction::versioned::VersionedTransaction,
    tlatoani_arena::{accounts, constants::CONFIG_SEED, id, instruction},
};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args().skip(1);
    let signer = read_keypair_file(args.next().ok_or("Falta la ruta del firmante")?)?;
    let blockhash = args.next().ok_or("Falta el blockhash reciente")?.parse()?;
    let payer = signer.pubkey();
    let config = Pubkey::find_program_address(&[CONFIG_SEED], &id()).0;
    let program_data =
        Pubkey::find_program_address(&[id().as_ref()], &bpf_loader_upgradeable::ID).0;
    let ix = Instruction {
        program_id: id(),
        accounts: accounts::InitializeConfig {
            payer,
            program_data,
            config,
            system_program: system_program::ID,
        }
        .to_account_metas(None),
        data: instruction::InitializeConfig { authority: payer }.data(),
    };
    let msg = Message::new_with_blockhash(&[ix], Some(&payer), &blockhash);
    let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &[&signer])?;
    eprintln!(
        "Programa {} · Config {} · Autoridad {}",
        id(),
        config,
        payer
    );
    println!("{}", STANDARD.encode(bincode::serialize(&tx)?));
    Ok(())
}
