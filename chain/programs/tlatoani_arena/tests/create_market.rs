mod common;

use {
    anchor_lang::{
        prelude::Pubkey,
        solana_program::{instruction::Instruction, system_program},
        AccountDeserialize, InstructionData, ToAccountMetas,
    },
    common::*,
    litesvm::LiteSVM,
    solana_keypair::Keypair,
    solana_signer::Signer,
};

const MERCADO: [u8; 16] = [7; 16];
const HASH: [u8; 32] = [9; 32];
const CIERRE: i64 = AHORA + 3_600; // dentro de una hora
const OBSERVACION: i64 = AHORA + 7_200; // dentro de dos horas

fn market_pda(market_id: [u8; 16]) -> Pubkey {
    Pubkey::find_program_address(
        &[tlatoani_arena::constants::MARKET_SEED, market_id.as_ref()],
        &tlatoani_arena::id(),
    )
    .0
}

fn create_market_ix(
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

fn read_market(svm: &LiteSVM, market_id: [u8; 16]) -> tlatoani_arena::state::Market {
    let account = svm.get_account(&market_pda(market_id)).unwrap();
    let mut data: &[u8] = &account.data;
    tlatoani_arena::state::Market::try_deserialize(&mut data).unwrap()
}

/// Un simulador con la configuración ya inicializada; el pagador es la autoridad.
fn setup_con_config() -> (LiteSVM, Keypair) {
    let (mut svm, authority) = setup();
    let ix = initialize_config_ix(&authority.pubkey(), authority.pubkey());
    send(&mut svm, &authority, ix).unwrap();
    (svm, authority)
}

#[test]
fn crea_un_mercado_valido() {
    let (mut svm, authority) = setup_con_config();
    let ix = create_market_ix(&authority.pubkey(), MERCADO, CIERRE, OBSERVACION, HASH);

    assert!(send(&mut svm, &authority, ix).is_ok());

    let market = read_market(&svm, MERCADO);
    assert_eq!(market.market_id, MERCADO);
    assert_eq!(market.locks_at, CIERRE);
    assert_eq!(market.observe_at, OBSERVACION);
    assert_eq!(market.spec_hash, HASH);
    assert_eq!(market.created_at, AHORA);
}

#[test]
fn solo_la_autoridad_puede_crear_mercados() {
    let (mut svm, _authority) = setup_con_config();
    let intruso = nuevo_pagador(&mut svm);
    let ix = create_market_ix(&intruso.pubkey(), MERCADO, CIERRE, OBSERVACION, HASH);

    falla_con(send(&mut svm, &intruso, ix), "Unauthorized");
}

#[test]
fn el_cierre_debe_ser_futuro() {
    let (mut svm, authority) = setup_con_config();

    // En el pasado.
    let ix = create_market_ix(&authority.pubkey(), MERCADO, AHORA - 1, OBSERVACION, HASH);
    falla_con(send(&mut svm, &authority, ix), "InvalidLockTime");

    // Justo ahora: tampoco es futuro (caso límite).
    let ix = create_market_ix(&authority.pubkey(), MERCADO, AHORA, OBSERVACION, HASH);
    falla_con(send(&mut svm, &authority, ix), "InvalidLockTime");
}

#[test]
fn el_cierre_no_puede_ser_posterior_a_la_observacion() {
    let (mut svm, authority) = setup_con_config();
    let ix = create_market_ix(
        &authority.pubkey(),
        MERCADO,
        OBSERVACION + 1,
        OBSERVACION,
        HASH,
    );

    falla_con(send(&mut svm, &authority, ix), "InvalidObserveTime");
}

#[test]
fn el_cierre_puede_ser_igual_a_la_observacion() {
    let (mut svm, authority) = setup_con_config();
    let ix = create_market_ix(&authority.pubkey(), MERCADO, CIERRE, CIERRE, HASH);

    assert!(send(&mut svm, &authority, ix).is_ok());
}

#[test]
fn un_hash_de_ceros_se_rechaza() {
    let (mut svm, authority) = setup_con_config();
    let ix = create_market_ix(&authority.pubkey(), MERCADO, CIERRE, OBSERVACION, [0; 32]);

    falla_con(send(&mut svm, &authority, ix), "EmptyHash");
}

#[test]
fn no_se_puede_crear_el_mismo_mercado_dos_veces() {
    let (mut svm, authority) = setup_con_config();
    let ix = create_market_ix(&authority.pubkey(), MERCADO, CIERRE, OBSERVACION, HASH);
    assert!(send(&mut svm, &authority, ix).is_ok());

    // Mismo market_id con otro cierre: la cuenta ya existe y debe fallar.
    let ix = create_market_ix(&authority.pubkey(), MERCADO, CIERRE + 60, OBSERVACION, HASH);
    assert!(send(&mut svm, &authority, ix).is_err());

    assert_eq!(read_market(&svm, MERCADO).locks_at, CIERRE);
}
