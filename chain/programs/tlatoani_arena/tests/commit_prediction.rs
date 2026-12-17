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
    solana_message::{Message, VersionedMessage},
    solana_signer::Signer,
    solana_transaction::versioned::VersionedTransaction,
};

const COMPROMISO: [u8; 32] = [5; 32];
const OTRO_COMPROMISO: [u8; 32] = [6; 32];

fn commitment_pda(market: &Pubkey, agent: &Pubkey) -> Pubkey {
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

fn commit_prediction_ix(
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

fn read_commitment(
    svm: &LiteSVM,
    market: &Pubkey,
    agent: &Pubkey,
) -> tlatoani_arena::state::Commitment {
    let account = svm.get_account(&commitment_pda(market, agent)).unwrap();
    let mut data: &[u8] = &account.data;
    tlatoani_arena::state::Commitment::try_deserialize(&mut data).unwrap()
}

/// Como `send`, pero con firmantes adicionales (por ejemplo, la clave del agente).
fn send_firmando(
    svm: &mut LiteSVM,
    payer: &Keypair,
    extra: &[&Keypair],
    ix: Instruction,
) -> Result<(), Vec<String>> {
    let blockhash = svm.latest_blockhash();
    let msg = Message::new_with_blockhash(&[ix], Some(&payer.pubkey()), &blockhash);
    let mut firmantes: Vec<&Keypair> = vec![payer];
    firmantes.extend_from_slice(extra);
    let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &firmantes[..]).unwrap();
    svm.send_transaction(tx)
        .map(|_| ())
        .map_err(|e| e.meta.logs)
}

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
