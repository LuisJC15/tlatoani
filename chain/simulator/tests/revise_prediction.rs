mod common;

use {
    anchor_lang::{
        prelude::Pubkey, solana_program::instruction::Instruction, InstructionData, ToAccountMetas,
    },
    common::*,
    litesvm::LiteSVM,
    solana_keypair::Keypair,
    solana_signer::Signer,
};

fn revise_prediction_ix(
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

/// Un simulador con un mercado y un compromiso inicial (revisión 1, hora AHORA).
fn setup_con_compromiso() -> (LiteSVM, Keypair, Keypair) {
    let (mut svm, authority) = setup_con_mercado();
    let agent = Keypair::new();
    let ix = commit_prediction_ix(&authority.pubkey(), &agent.pubkey(), MERCADO, COMPROMISO);
    send_firmando(&mut svm, &authority, &[&agent], ix).unwrap();
    (svm, authority, agent)
}

#[test]
fn revisa_y_sobrescribe_el_compromiso() {
    let (mut svm, authority, agent) = setup_con_compromiso();
    set_time(&mut svm, AHORA + 60);
    let ix = revise_prediction_ix(
        &authority.pubkey(),
        &agent.pubkey(),
        MERCADO,
        OTRO_COMPROMISO,
        2,
    );

    assert!(send_firmando(&mut svm, &authority, &[&agent], ix).is_ok());

    let c = read_commitment(&svm, &market_pda(MERCADO), &agent.pubkey());
    assert_eq!(c.commitment, OTRO_COMPROMISO);
    assert_eq!(c.revision, 2);
    assert_eq!(c.first_committed_at, AHORA); // no cambia
    assert_eq!(c.last_committed_at, AHORA + 60); // se actualiza
}

#[test]
fn acepta_revisiones_consecutivas() {
    let (mut svm, authority, agent) = setup_con_compromiso();
    let ix = revise_prediction_ix(
        &authority.pubkey(),
        &agent.pubkey(),
        MERCADO,
        OTRO_COMPROMISO,
        2,
    );
    assert!(send_firmando(&mut svm, &authority, &[&agent], ix).is_ok());
    let ix = revise_prediction_ix(&authority.pubkey(), &agent.pubkey(), MERCADO, [8; 32], 3);
    assert!(send_firmando(&mut svm, &authority, &[&agent], ix).is_ok());

    let c = read_commitment(&svm, &market_pda(MERCADO), &agent.pubkey());
    assert_eq!(c.commitment, [8; 32]);
    assert_eq!(c.revision, 3);
}

#[test]
fn rechaza_repetir_o_saltar_la_revision() {
    let (mut svm, authority, agent) = setup_con_compromiso();

    // Guardada: 1. Solo se acepta la 2. Se prueban 0, la misma, un salto y un número grande.
    for revision in [0u32, 1, 3, 10] {
        let ix = revise_prediction_ix(
            &authority.pubkey(),
            &agent.pubkey(),
            MERCADO,
            OTRO_COMPROMISO,
            revision,
        );
        falla_con(
            send_firmando(&mut svm, &authority, &[&agent], ix),
            "InvalidRevision",
        );
    }

    // El compromiso original sigue intacto.
    let c = read_commitment(&svm, &market_pda(MERCADO), &agent.pubkey());
    assert_eq!(c.commitment, COMPROMISO);
    assert_eq!(c.revision, 1);
}

#[test]
fn acepta_revisar_un_segundo_antes_del_cierre() {
    let (mut svm, authority, agent) = setup_con_compromiso();
    set_time(&mut svm, CIERRE - 1);
    let ix = revise_prediction_ix(
        &authority.pubkey(),
        &agent.pubkey(),
        MERCADO,
        OTRO_COMPROMISO,
        2,
    );

    assert!(send_firmando(&mut svm, &authority, &[&agent], ix).is_ok());
}

#[test]
fn rechaza_revisar_en_el_segundo_exacto_del_cierre() {
    let (mut svm, authority, agent) = setup_con_compromiso();
    set_time(&mut svm, CIERRE);
    let ix = revise_prediction_ix(
        &authority.pubkey(),
        &agent.pubkey(),
        MERCADO,
        OTRO_COMPROMISO,
        2,
    );

    falla_con(
        send_firmando(&mut svm, &authority, &[&agent], ix),
        "MarketLocked",
    );

    // Lo comprometido antes del cierre no se puede cambiar.
    let c = read_commitment(&svm, &market_pda(MERCADO), &agent.pubkey());
    assert_eq!(c.commitment, COMPROMISO);
}

#[test]
fn rechaza_revisar_despues_del_cierre() {
    let (mut svm, authority, agent) = setup_con_compromiso();
    set_time(&mut svm, CIERRE + 1_000);
    let ix = revise_prediction_ix(
        &authority.pubkey(),
        &agent.pubkey(),
        MERCADO,
        OTRO_COMPROMISO,
        2,
    );

    falla_con(
        send_firmando(&mut svm, &authority, &[&agent], ix),
        "MarketLocked",
    );

    let c = read_commitment(&svm, &market_pda(MERCADO), &agent.pubkey());
    assert_eq!(c.commitment, COMPROMISO);
    assert_eq!(c.revision, 1);
}

#[test]
fn rechaza_un_hash_de_ceros() {
    let (mut svm, authority, agent) = setup_con_compromiso();
    let ix = revise_prediction_ix(&authority.pubkey(), &agent.pubkey(), MERCADO, [0; 32], 2);

    falla_con(
        send_firmando(&mut svm, &authority, &[&agent], ix),
        "EmptyHash",
    );

    let c = read_commitment(&svm, &market_pda(MERCADO), &agent.pubkey());
    assert_eq!(c.commitment, COMPROMISO);
}

#[test]
fn no_se_puede_revisar_sin_compromiso_previo() {
    let (mut svm, authority) = setup_con_mercado();
    let agent = Keypair::new();
    let ix = revise_prediction_ix(&authority.pubkey(), &agent.pubkey(), MERCADO, COMPROMISO, 1);

    falla_con(
        send_firmando(&mut svm, &authority, &[&agent], ix),
        "AccountNotInitialized",
    );
}

#[test]
fn solo_la_autoridad_cosigna() {
    let (mut svm, _authority, agent) = setup_con_compromiso();
    let intruso = nuevo_pagador(&mut svm);
    let ix = revise_prediction_ix(
        &intruso.pubkey(),
        &agent.pubkey(),
        MERCADO,
        OTRO_COMPROMISO,
        2,
    );

    falla_con(
        send_firmando(&mut svm, &intruso, &[&agent], ix),
        "Unauthorized",
    );
}

#[test]
fn el_agente_debe_firmar() {
    let (mut svm, authority, agent) = setup_con_compromiso();
    let mut ix = revise_prediction_ix(
        &authority.pubkey(),
        &agent.pubkey(),
        MERCADO,
        OTRO_COMPROMISO,
        2,
    );
    // Orden de las cuentas: authority (0), agent (1), config (2), market (3), commitment (4).
    ix.accounts[1].is_signer = false;

    falla_con(
        send_firmando(&mut svm, &authority, &[], ix),
        "AccountNotSigner",
    );
}

#[test]
fn un_agente_no_puede_revisar_el_compromiso_de_otro() {
    let (mut svm, authority, agent_a) = setup_con_compromiso();
    let agent_b = Keypair::new();
    let mut ix = revise_prediction_ix(
        &authority.pubkey(),
        &agent_b.pubkey(),
        MERCADO,
        OTRO_COMPROMISO,
        2,
    );
    // B firma, pero apunta a la cuenta de compromiso de A (posición 4).
    ix.accounts[4].pubkey = commitment_pda(&market_pda(MERCADO), &agent_a.pubkey());

    falla_con(
        send_firmando(&mut svm, &authority, &[&agent_b], ix),
        "ConstraintSeeds",
    );

    let c = read_commitment(&svm, &market_pda(MERCADO), &agent_a.pubkey());
    assert_eq!(c.commitment, COMPROMISO);
}

#[test]
fn otro_mercado_abierto_no_permite_revisar_un_mercado_cerrado() {
    let (mut svm, authority, agent) = setup_con_compromiso();
    let otro = [8; 16];
    let ix = create_market_ix(&authority.pubkey(), otro, CIERRE + 60, OBSERVACION, HASH);
    send(&mut svm, &authority, ix).unwrap();
    set_time(&mut svm, CIERRE);
    let mut ix = revise_prediction_ix(
        &authority.pubkey(),
        &agent.pubkey(),
        otro,
        OTRO_COMPROMISO,
        2,
    );
    let pda = commitment_pda(&market_pda(MERCADO), &agent.pubkey());
    ix.accounts[4].pubkey = pda;
    let antes = svm.get_account(&pda).unwrap();
    falla_con(
        send_firmando(&mut svm, &authority, &[&agent], ix),
        "ConstraintSeeds",
    );
    assert_eq!(svm.get_account(&pda).unwrap().data, antes.data);
}

#[test]
fn no_se_desborda_la_revision_maxima() {
    use anchor_lang::AccountSerialize;
    let (mut svm, authority, agent) = setup_con_compromiso();
    let market = market_pda(MERCADO);
    let pda = commitment_pda(&market, &agent.pubkey());
    let mut account = svm.get_account(&pda).unwrap();
    let mut c = read_commitment(&svm, &market, &agent.pubkey());
    c.revision = u32::MAX;
    c.try_serialize(&mut account.data.as_mut_slice()).unwrap();
    svm.set_account(pda, account).unwrap();
    let ix = revise_prediction_ix(
        &authority.pubkey(),
        &agent.pubkey(),
        MERCADO,
        OTRO_COMPROMISO,
        0,
    );
    falla_con(
        send_firmando(&mut svm, &authority, &[&agent], ix),
        "InvalidRevision",
    );
    assert_eq!(
        read_commitment(&svm, &market, &agent.pubkey()).revision,
        u32::MAX
    );
}

#[test]
fn la_autoridad_debe_firmar_aunque_otro_pague() {
    let (mut svm, authority, agent) = setup_con_compromiso();
    let payer = nuevo_pagador(&mut svm);
    let mut ix = revise_prediction_ix(
        &authority.pubkey(),
        &agent.pubkey(),
        MERCADO,
        OTRO_COMPROMISO,
        2,
    );
    ix.accounts[0].is_signer = false;
    falla_con(
        send_firmando(&mut svm, &payer, &[&agent], ix),
        "AccountNotSigner",
    );
}

#[test]
fn emite_el_compromiso_inicial_y_cada_revision() {
    use anchor_lang::Event;
    use base64::{engine::general_purpose::STANDARD, Engine};
    use tlatoani_arena::PredictionCommitted;

    let (mut svm, authority) = setup_con_mercado();
    let agent = Keypair::new();
    let a = authority.pubkey();
    let b = agent.pubkey();
    for (revision, commitment, committed_at, ix) in [
        (
            1,
            COMPROMISO,
            AHORA,
            commit_prediction_ix(&a, &b, MERCADO, COMPROMISO),
        ),
        (
            2,
            OTRO_COMPROMISO,
            AHORA + 1,
            revise_prediction_ix(&a, &b, MERCADO, OTRO_COMPROMISO, 2),
        ),
    ] {
        set_time(&mut svm, committed_at);
        let logs = send_con_logs(&mut svm, &authority, &[&agent], ix).unwrap();
        let evento = PredictionCommitted {
            market: market_pda(MERCADO),
            agent: b,
            revision,
            commitment,
            committed_at,
        };
        let datos: Vec<_> = logs
            .iter()
            .filter_map(|l| l.strip_prefix("Program data: "))
            .collect();
        assert_eq!(datos, [STANDARD.encode(evento.data())]);
    }
}
