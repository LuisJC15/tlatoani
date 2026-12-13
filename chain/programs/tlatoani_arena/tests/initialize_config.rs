use {
    anchor_lang::{
        prelude::Pubkey,
        solana_program::{instruction::Instruction, system_program},
        AccountDeserialize, InstructionData, ToAccountMetas,
    },
    litesvm::LiteSVM,
    solana_keypair::Keypair,
    solana_message::{Message, VersionedMessage},
    solana_signer::Signer,
    solana_transaction::versioned::VersionedTransaction,
};

/// Un simulador con el programa cargado y un pagador con fondos.
fn setup() -> (LiteSVM, Keypair) {
    let mut svm = LiteSVM::new();
    let bytes = include_bytes!(concat!(
        env!("CARGO_TARGET_TMPDIR"),
        "/../deploy/tlatoani_arena.so"
    ));
    svm.add_program(tlatoani_arena::id(), bytes).unwrap();
    let payer = Keypair::new();
    svm.airdrop(&payer.pubkey(), 1_000_000_000).unwrap();
    (svm, payer)
}

fn config_pda() -> Pubkey {
    Pubkey::find_program_address(
        &[tlatoani_arena::constants::CONFIG_SEED],
        &tlatoani_arena::id(),
    )
    .0
}

fn initialize_config_ix(payer: &Pubkey, authority: Pubkey) -> Instruction {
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

/// Firma y envía una instrucción; devuelve true si la transacción salió bien.
fn send(svm: &mut LiteSVM, payer: &Keypair, ix: Instruction) -> bool {
    let blockhash = svm.latest_blockhash();
    let msg = Message::new_with_blockhash(&[ix], Some(&payer.pubkey()), &blockhash);
    let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &[payer]).unwrap();
    svm.send_transaction(tx).is_ok()
}

fn read_config(svm: &LiteSVM) -> tlatoani_arena::state::ArenaConfig {
    let account = svm.get_account(&config_pda()).unwrap();
    let mut data: &[u8] = &account.data;
    tlatoani_arena::state::ArenaConfig::try_deserialize(&mut data).unwrap()
}

#[test]
fn guarda_la_autoridad() {
    let (mut svm, payer) = setup();
    let authority = Keypair::new().pubkey();

    assert!(send(
        &mut svm,
        &payer,
        initialize_config_ix(&payer.pubkey(), authority)
    ));

    assert_eq!(read_config(&svm).authority, authority);
}

#[test]
fn una_segunda_inicializacion_falla_y_no_cambia_la_autoridad() {
    let (mut svm, payer) = setup();
    let authority = Keypair::new().pubkey();
    assert!(send(
        &mut svm,
        &payer,
        initialize_config_ix(&payer.pubkey(), authority)
    ));

    // Otra persona intenta quedarse con la configuración usando otra autoridad.
    let intruso = Keypair::new().pubkey();
    assert!(!send(
        &mut svm,
        &payer,
        initialize_config_ix(&payer.pubkey(), intruso)
    ));

    assert_eq!(read_config(&svm).authority, authority);
}
