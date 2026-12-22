#![allow(dead_code)]

use {
    anchor_lang::{
        prelude::{Clock, Pubkey},
        solana_program::{
            bpf_loader_upgradeable::{self, UpgradeableLoaderState},
            instruction::Instruction,
            system_program,
        },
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
pub const MERCADO: [u8; 16] = [7; 16];
pub const HASH: [u8; 32] = [9; 32]; // hash de la especificación del mercado
pub const CIERRE: i64 = AHORA + 3_600; // dentro de una hora
pub const OBSERVACION: i64 = AHORA + 7_200; // dentro de dos horas

/// Un simulador con el programa cargado, el reloj en `AHORA` y un pagador con fondos.
pub fn setup() -> (LiteSVM, Keypair) {
    let mut svm = LiteSVM::new();
    let bytes = include_bytes!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../target/deploy/tlatoani_arena.so"
    ));
    svm.add_program(tlatoani_arena::id(), bytes).unwrap();
    set_time(&mut svm, AHORA);
    let payer = nuevo_pagador(&mut svm);
    // LiteSVM carga programas inmutables. Simulamos el despliegue actualizable de devnet.
    let address = program_data_pda();
    let mut account = svm.get_account(&address).unwrap();
    let metadata = UpgradeableLoaderState::ProgramData {
        slot: 0,
        upgrade_authority_address: Some(payer.pubkey()),
    };
    bincode::serialize_into(account.data.as_mut_slice(), &metadata).unwrap();
    svm.set_account(address, account).unwrap();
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

pub fn program_data_pda() -> Pubkey {
    Pubkey::find_program_address(
        &[tlatoani_arena::id().as_ref()],
        &bpf_loader_upgradeable::ID,
    )
    .0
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
            program_data: program_data_pda(),
            config: config_pda(),
            system_program: system_program::ID,
        }
        .to_account_metas(None),
    )
}

pub fn market_pda(market_id: [u8; 16]) -> Pubkey {
    Pubkey::find_program_address(
        &[tlatoani_arena::constants::MARKET_SEED, market_id.as_ref()],
        &tlatoani_arena::id(),
    )
    .0
}

pub fn create_market_ix(
    authority: &Pubkey,
    market_id: [u8; 16],
    locks_at: i64,
    observe_at: i64,
    spec_hash: [u8; 32],
) -> Instruction {
    Instruction::new_with_bytes(
        tlatoani_arena::id(),
        &tlatoani_arena::instruction::CreateMarket {
            market_id,
            locks_at,
            observe_at,
            spec_hash,
        }
        .data(),
        tlatoani_arena::accounts::CreateMarket {
            authority: *authority,
            config: config_pda(),
            market: market_pda(market_id),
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

pub fn read_market(svm: &LiteSVM, market_id: [u8; 16]) -> tlatoani_arena::state::Market {
    let account = svm.get_account(&market_pda(market_id)).unwrap();
    let mut data: &[u8] = &account.data;
    tlatoani_arena::state::Market::try_deserialize(&mut data).unwrap()
}

/// Un simulador con la configuración ya inicializada; el pagador es la autoridad.
pub fn setup_con_config() -> (LiteSVM, Keypair) {
    let (mut svm, authority) = setup();
    let ix = initialize_config_ix(&authority.pubkey(), authority.pubkey());
    send(&mut svm, &authority, ix).unwrap();
    (svm, authority)
}

/// Lo anterior, más un mercado creado (cierra en `CIERRE`, se observa en `OBSERVACION`).
pub fn setup_con_mercado() -> (LiteSVM, Keypair) {
    let (mut svm, authority) = setup_con_config();
    let ix = create_market_ix(&authority.pubkey(), MERCADO, CIERRE, OBSERVACION, HASH);
    send(&mut svm, &authority, ix).unwrap();
    (svm, authority)
}

// ---- Auxiliares de commit_prediction (compartidos con revise_prediction) ----

pub const COMPROMISO: [u8; 32] = [5; 32];
pub const OTRO_COMPROMISO: [u8; 32] = [6; 32];

pub fn commitment_pda(market: &Pubkey, agent: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(
        &[
            tlatoani_arena::constants::COMMIT_SEED,
            market.as_ref(),
            agent.as_ref(),
        ],
        &tlatoani_arena::id(),
    )
    .0
}

pub fn commit_prediction_ix(
    authority: &Pubkey,
    agent: &Pubkey,
    market_id: [u8; 16],
    commitment_hash: [u8; 32],
) -> Instruction {
    let market = market_pda(market_id);
    Instruction::new_with_bytes(
        tlatoani_arena::id(),
        &tlatoani_arena::instruction::CommitPrediction { commitment_hash }.data(),
        tlatoani_arena::accounts::CommitPrediction {
            authority: *authority,
            agent: *agent,
            config: config_pda(),
            market,
            commitment: commitment_pda(&market, agent),
            system_program: system_program::ID,
        }
        .to_account_metas(None),
    )
}

pub fn read_commitment(
    svm: &LiteSVM,
    market: &Pubkey,
    agent: &Pubkey,
) -> tlatoani_arena::state::Commitment {
    let account = svm.get_account(&commitment_pda(market, agent)).unwrap();
    let mut data: &[u8] = &account.data;
    tlatoani_arena::state::Commitment::try_deserialize(&mut data).unwrap()
}

/// Como `send`, pero con firmantes adicionales (por ejemplo, la clave del agente).
pub fn send_firmando(
    svm: &mut LiteSVM,
    payer: &Keypair,
    extra: &[&Keypair],
    ix: Instruction,
) -> Result<(), Vec<String>> {
    send_con_logs(svm, payer, extra, ix).map(|_| ())
}

pub fn send_con_logs(
    svm: &mut LiteSVM,
    payer: &Keypair,
    extra: &[&Keypair],
    ix: Instruction,
) -> Result<Vec<String>, Vec<String>> {
    let blockhash = svm.latest_blockhash();
    let msg = Message::new_with_blockhash(&[ix], Some(&payer.pubkey()), &blockhash);
    let mut firmantes: Vec<&Keypair> = vec![payer];
    firmantes.extend_from_slice(extra);
    let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &firmantes[..]).unwrap();
    svm.send_transaction(tx)
        .map(|meta| meta.logs)
        .map_err(|e| e.meta.logs)
}

pub fn revise_prediction_ix(
    authority: &Pubkey,
    agent: &Pubkey,
    market_id: [u8; 16],
    commitment_hash: [u8; 32],
    revision: u32,
) -> Instruction {
    let market = market_pda(market_id);
    Instruction::new_with_bytes(
        tlatoani_arena::id(),
        &tlatoani_arena::instruction::RevisePrediction {
            commitment_hash,
            revision,
        }
        .data(),
        tlatoani_arena::accounts::RevisePrediction {
            authority: *authority,
            agent: *agent,
            config: config_pda(),
            market,
            commitment: commitment_pda(&market, agent),
        }
        .to_account_metas(None),
    )
}
