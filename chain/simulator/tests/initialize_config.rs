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

#[test]
fn solo_la_autoridad_de_actualizacion_puede_inicializar() {
    let (mut svm, deployer) = setup();
    let intruso = nuevo_pagador(&mut svm);
    let ix = initialize_config_ix(&intruso.pubkey(), intruso.pubkey());
    falla_con(send(&mut svm, &intruso, ix), "Unauthorized");
    assert!(svm.get_account(&config_pda()).is_none());
    let ix = initialize_config_ix(&deployer.pubkey(), deployer.pubkey());
    send(&mut svm, &deployer, ix).unwrap();
}

#[test]
fn rechaza_autoridad_nula() {
    let (mut svm, deployer) = setup();
    let ix = initialize_config_ix(&deployer.pubkey(), Default::default());
    falla_con(send(&mut svm, &deployer, ix), "InvalidAuthority");
    assert!(svm.get_account(&config_pda()).is_none());
}

#[test]
fn rechaza_program_data_de_otro_programa() {
    let (mut svm, deployer) = setup();
    let otro = Keypair::new().pubkey();
    let copia = svm.get_account(&program_data_pda()).unwrap();
    svm.set_account(otro, copia).unwrap();
    let mut ix = initialize_config_ix(&deployer.pubkey(), deployer.pubkey());
    ix.accounts[1].pubkey = otro;
    falla_con(send(&mut svm, &deployer, ix), "ConstraintSeeds");
    assert!(svm.get_account(&config_pda()).is_none());
}
