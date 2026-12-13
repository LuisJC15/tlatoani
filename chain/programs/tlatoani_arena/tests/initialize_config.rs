mod common;

use {common::*, solana_keypair::Keypair, solana_signer::Signer};

#[test]
fn guarda_la_autoridad() {
    let (mut svm, payer) = setup();
    let authority = Keypair::new().pubkey();

    assert!(send(
        &mut svm,
        &payer,
        initialize_config_ix(&payer.pubkey(), authority)
    )
    .is_ok());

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
    )
    .is_ok());

    // Otra persona intenta quedarse con la configuración usando otra autoridad.
    let intruso = Keypair::new().pubkey();
    assert!(send(
        &mut svm,
        &payer,
        initialize_config_ix(&payer.pubkey(), intruso)
    )
    .is_err());

    assert_eq!(read_config(&svm).authority, authority);
}
