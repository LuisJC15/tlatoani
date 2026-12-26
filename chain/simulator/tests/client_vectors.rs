mod common;

use {
    anchor_lang::{prelude::Pubkey, solana_program::instruction::Instruction, AccountSerialize},
    base64::{engine::general_purpose::STANDARD, Engine},
    common::*,
    serde_json::{json, Value},
    tlatoani_arena::{state::*, COMMIT_SEED, CONFIG_SEED, MARKET_SEED},
};

fn instruction(ix: Instruction) -> Value {
    let accounts: Vec<_> = ix
        .accounts
        .iter()
        .map(|a| json!([a.pubkey.to_string(), a.is_signer, a.is_writable]))
        .collect();
    json!({"accounts": accounts, "data": STANDARD.encode(ix.data)})
}

fn account(value: impl AccountSerialize) -> String {
    let mut bytes = Vec::new();
    value.try_serialize(&mut bytes).unwrap();
    STANDARD.encode(bytes)
}

#[test]
fn contrato_del_cliente_typescript() {
    let authority = Pubkey::new_from_array([1; 32]);
    let agent = Pubkey::new_from_array([2; 32]);
    let market_id = [
        0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc, 0x4d, 0xef, 0x80, 0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc,
        0xde,
    ];
    let spec_hash = [
        0x38, 0x81, 0xea, 0xf2, 0x73, 0x15, 0xf7, 0x61, 0xf2, 0x65, 0xbd, 0xab, 0xb5, 0x98, 0x96,
        0x36, 0x85, 0xd9, 0x06, 0x04, 0x7f, 0xcb, 0x6f, 0xfd, 0xbc, 0xf5, 0x82, 0x46, 0xb4, 0x0a,
        0x4e, 0x96,
    ];
    let locks_at = 1796083140;
    let observe_at = 1796148000;
    let program = tlatoani_arena::id();
    let (config, c) = Pubkey::find_program_address(&[CONFIG_SEED], &program);
    let (market, m) = Pubkey::find_program_address(&[MARKET_SEED, &market_id], &program);
    let (commitment, p) =
        Pubkey::find_program_address(&[COMMIT_SEED, market.as_ref(), agent.as_ref()], &program);
    let vectors = json!({
        "program": program.to_string(),
        "authority": authority.to_string(),
        "agent": agent.to_string(),
        "config": [config.to_string(), c],
        "market": [market.to_string(), m],
        "commitment": [commitment.to_string(), p],
        "configData": account(ArenaConfig { authority, bump: c }),
        "marketData": account(Market {
            market_id, locks_at, observe_at, spec_hash, created_at: 1796000000, bump: m,
        }),
        "commitmentData": account(Commitment {
            market, agent, commitment: OTRO_COMPROMISO, revision: 2,
            first_committed_at: 1796000001, last_committed_at: 1796000002, bump: p,
        }),
        "create": instruction(create_market_ix(&authority, market_id, locks_at, observe_at, spec_hash)),
        "commit": instruction(commit_prediction_ix(&authority, &agent, market_id, COMPROMISO)),
        "revise": instruction(revise_prediction_ix(&authority, &agent, market_id, OTRO_COMPROMISO, 2))
    });
    let expected: Value = serde_json::from_str(include_str!("client_vectors.json")).unwrap();
    assert_eq!(vectors, expected);
}
