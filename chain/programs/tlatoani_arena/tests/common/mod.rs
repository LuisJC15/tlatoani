#![allow(dead_code)]

use {
    anchor_lang::{
        prelude::{Clock, Pubkey},
        solana_program::{instruction::Instruction, system_program},
        AccountDeserialize, InstructionData, ToAccountMetas,
    },
    litesvm::LiteSVM,
    solana_keypair::Keypair,
    solana_message::{Message, VersionedMessage},
    solana_signer::Signer,
    solana_transaction::versioned::VersionedTransaction,
};

/// Hora simulada con la que arrancan las pruebas, en segundos Unix.
pub const AHORA: i64 = 1_800_000_000;

/// Un simulador con el programa cargado, el reloj en `AHORA` y un pagador con fondos.
pub fn setup() -> (LiteSVM, Keypair) {
    let mut svm = LiteSVM::new();
    let bytes = include_bytes!(concat!(
        env!("CARGO_TARGET_TMPDIR"),
        "/../deploy/tlatoani_arena.so"
    ));
    svm.add_program(tlatoani_arena::id(), bytes).unwrap();
    set_time(&mut svm, AHORA);
    let payer = nuevo_pagador(&mut svm);
    (svm, payer)
}

/// Una clave nueva con 1 SOL simulado.
pub fn nuevo_pagador(svm: &mut LiteSVM) -> Keypair {
    let kp = Keypair::new();
    svm.airdrop(&kp.pubkey(), 1_000_000_000).unwrap();
    kp
}

/// Fija la hora del reloj de la cadena simulada (segundos Unix).
pub fn set_time(svm: &mut LiteSVM, unix_timestamp: i64) {
    let mut clock = svm.get_sysvar::<Clock>();
    clock.unix_timestamp = unix_timestamp;
    svm.set_sysvar::<Clock>(&clock);
}

pub fn config_pda() -> Pubkey {
    Pubkey::find_program_address(
        &[tlatoani_arena::constants::CONFIG_SEED],
        &tlatoani_arena::id(),
    )
    .0
}

pub fn initialize_config_ix(payer: &Pubkey, authority: Pubkey) -> Instruction {
    Instruction::new_with_bytes(
        tlatoani_arena::id(),
        &tlatoani_arena::instruction::InitializeConfig { authority }.data(),
        tlatoani_arena::accounts::InitializeConfig {
            payer: *payer,
            config: config_pda(),
            system_program: system_program::ID,
        }
        .to_account_metas(None),
    )
}

/// Firma y envía una instrucción. Si falla, devuelve los registros de la transacción.
pub fn send(svm: &mut LiteSVM, payer: &Keypair, ix: Instruction) -> Result<(), Vec<String>> {
    let blockhash = svm.latest_blockhash();
    let msg = Message::new_with_blockhash(&[ix], Some(&payer.pubkey()), &blockhash);
    let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &[payer]).unwrap();
    svm.send_transaction(tx)
        .map(|_| ())
        .map_err(|e| e.meta.logs)
}

/// Comprueba que la transacción falló con un error de Anchor con ese nombre.
pub fn falla_con(res: Result<(), Vec<String>>, nombre: &str) {
    let logs = res.expect_err("la transacción debía fallar");
    assert!(
        logs.iter().any(|l| l.contains(nombre)),
        "se esperaba el error {nombre}, pero los registros fueron:\n{}",
        logs.join("\n")
    );
}

pub fn read_config(svm: &LiteSVM) -> tlatoani_arena::state::ArenaConfig {
    let account = svm.get_account(&config_pda()).unwrap();
    let mut data: &[u8] = &account.data;
    tlatoani_arena::state::ArenaConfig::try_deserialize(&mut data).unwrap()
}
