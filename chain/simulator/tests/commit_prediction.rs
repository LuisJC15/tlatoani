mod common;

use {common::*, solana_keypair::Keypair, solana_signer::Signer};

#[test]
fn registra_el_primer_compromiso() {
    let (mut svm, authority) = setup_con_mercado();
    let agent = Keypair::new();
    let ix = commit_prediction_ix(&authority.pubkey(), &agent.pubkey(), MERCADO, COMPROMISO);

    assert!(send_firmando(&mut svm, &authority, &[&agent], ix).is_ok());

    let market = market_pda(MERCADO);
    let c = read_commitment(&svm, &market, &agent.pubkey());
    assert_eq!(c.market, market);
    assert_eq!(c.agent, agent.pubkey());
    assert_eq!(c.commitment, COMPROMISO);
    assert_eq!(c.revision, 1);
    assert_eq!(c.first_committed_at, AHORA);
    assert_eq!(c.last_committed_at, AHORA);
}

#[test]
fn acepta_un_segundo_antes_del_cierre() {
    let (mut svm, authority) = setup_con_mercado();
    set_time(&mut svm, CIERRE - 1);
    let agent = Keypair::new();
    let ix = commit_prediction_ix(&authority.pubkey(), &agent.pubkey(), MERCADO, COMPROMISO);

    assert!(send_firmando(&mut svm, &authority, &[&agent], ix).is_ok());

    let c = read_commitment(&svm, &market_pda(MERCADO), &agent.pubkey());
    assert_eq!(c.first_committed_at, CIERRE - 1);
}

#[test]
fn rechaza_en_el_segundo_exacto_del_cierre() {
    let (mut svm, authority) = setup_con_mercado();
    set_time(&mut svm, CIERRE);
    let agent = Keypair::new();
    let ix = commit_prediction_ix(&authority.pubkey(), &agent.pubkey(), MERCADO, COMPROMISO);

    falla_con(
        send_firmando(&mut svm, &authority, &[&agent], ix),
        "MarketLocked",
    );
}

#[test]
fn rechaza_despues_del_cierre() {
    let (mut svm, authority) = setup_con_mercado();
    set_time(&mut svm, CIERRE + 1_000);
    let agent = Keypair::new();
    let ix = commit_prediction_ix(&authority.pubkey(), &agent.pubkey(), MERCADO, COMPROMISO);

    falla_con(
        send_firmando(&mut svm, &authority, &[&agent], ix),
        "MarketLocked",
    );
}

#[test]
fn solo_la_autoridad_cosigna() {
    let (mut svm, _authority) = setup_con_mercado();
    let intruso = nuevo_pagador(&mut svm);
    let agent = Keypair::new();
    let ix = commit_prediction_ix(&intruso.pubkey(), &agent.pubkey(), MERCADO, COMPROMISO);

    falla_con(
        send_firmando(&mut svm, &intruso, &[&agent], ix),
        "Unauthorized",
    );
}

#[test]
fn el_agente_debe_firmar() {
    let (mut svm, authority) = setup_con_mercado();
    let agent = Keypair::new();
    let mut ix = commit_prediction_ix(&authority.pubkey(), &agent.pubkey(), MERCADO, COMPROMISO);
    // El orden de las cuentas es el de la estructura: authority (0), agent (1), ...
    ix.accounts[1].is_signer = false;

    falla_con(
        send_firmando(&mut svm, &authority, &[], ix),
        "AccountNotSigner",
    );
}

#[test]
fn rechaza_un_hash_de_ceros() {
    let (mut svm, authority) = setup_con_mercado();
    let agent = Keypair::new();
    let ix = commit_prediction_ix(&authority.pubkey(), &agent.pubkey(), MERCADO, [0; 32]);

    falla_con(
        send_firmando(&mut svm, &authority, &[&agent], ix),
        "EmptyHash",
    );
}

#[test]
fn un_agente_solo_compromete_una_vez_por_mercado() {
    let (mut svm, authority) = setup_con_mercado();
    let agent = Keypair::new();
    let ix = commit_prediction_ix(&authority.pubkey(), &agent.pubkey(), MERCADO, COMPROMISO);
    assert!(send_firmando(&mut svm, &authority, &[&agent], ix).is_ok());

    // Un segundo compromiso (otro hash) no puede sobrescribir el primero.
    let ix = commit_prediction_ix(
        &authority.pubkey(),
        &agent.pubkey(),
        MERCADO,
        OTRO_COMPROMISO,
    );
    assert!(send_firmando(&mut svm, &authority, &[&agent], ix).is_err());

    let c = read_commitment(&svm, &market_pda(MERCADO), &agent.pubkey());
    assert_eq!(c.commitment, COMPROMISO);
}

#[test]
fn dos_agentes_son_independientes() {
    let (mut svm, authority) = setup_con_mercado();
    let a = Keypair::new();
    let b = Keypair::new();

    let ix = commit_prediction_ix(&authority.pubkey(), &a.pubkey(), MERCADO, COMPROMISO);
    assert!(send_firmando(&mut svm, &authority, &[&a], ix).is_ok());
    let ix = commit_prediction_ix(&authority.pubkey(), &b.pubkey(), MERCADO, OTRO_COMPROMISO);
    assert!(send_firmando(&mut svm, &authority, &[&b], ix).is_ok());

    let market = market_pda(MERCADO);
    assert_eq!(
        read_commitment(&svm, &market, &a.pubkey()).commitment,
        COMPROMISO
    );
    assert_eq!(
        read_commitment(&svm, &market, &b.pubkey()).commitment,
        OTRO_COMPROMISO
    );
}

#[test]
fn rechaza_un_mercado_inexistente() {
    let (mut svm, authority) = setup_con_config(); // sin crear ningún mercado
    let agent = Keypair::new();
    let ix = commit_prediction_ix(&authority.pubkey(), &agent.pubkey(), MERCADO, COMPROMISO);

    falla_con(
        send_firmando(&mut svm, &authority, &[&agent], ix),
        "AccountNotInitialized",
    );
}

#[test]
fn autoridad_y_agente_deben_ser_claves_distintas() {
    let (mut svm, authority) = setup_con_mercado();
    let key = authority.pubkey();
    let ix = commit_prediction_ix(&key, &key, MERCADO, COMPROMISO);
    falla_con(send(&mut svm, &authority, ix), "SameSigner");
}
