mod common;

use {common::*, solana_signer::Signer};

#[test]
fn crea_un_mercado_valido() {
    let (mut svm, authority) = setup_con_config();
    let ix = create_market_ix(&authority.pubkey(), MERCADO, CIERRE, OBSERVACION, HASH);

    use anchor_lang::Event;
    use base64::{engine::general_purpose::STANDARD, Engine};

    let logs = send_con_logs(&mut svm, &authority, &[], ix).unwrap();
    let evento = tlatoani_arena::MarketCreated {
        market: market_pda(MERCADO),
        market_id: MERCADO,
        locks_at: CIERRE,
        observe_at: OBSERVACION,
        spec_hash: HASH,
    };
    assert!(logs.contains(&format!("Program data: {}", STANDARD.encode(evento.data()))));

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
