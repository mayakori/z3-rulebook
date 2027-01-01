use base64::{engine::general_purpose::STANDARD, Engine};
use minisign::{KeyPair, PublicKey, PublicKeyBox, SecretKeyBox};
use minisign_verify::{PublicKey as Verifier, Signature};
use std::{
    env, fs,
    io::{self, Read},
};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = env::args().collect();
    let version = semver::Version::parse(&args[2])?;
    let (pk, sk) = match args[1].as_str() {
        "preview" => {
            let KeyPair { pk, sk } = KeyPair::generate_unencrypted_keypair()?;
            (pk, sk)
        }
        "release" | "key-check" => {
            let key = include_str!("../../../../src-tauri/updater.pub").trim();
            let public = String::from_utf8(STANDARD.decode(key)?)?;
            let mut input = String::new();
            io::stdin().read_to_string(&mut input)?;
            let private = String::from_utf8(STANDARD.decode(input.trim())?)?;
            (
                PublicKey::from_box(PublicKeyBox::from_string(&public)?)?,
                SecretKeyBox::from_string(&private)?.into_secret_key(Some(String::new()))?,
            )
        }
        _ => return Err("invalid mode".into()),
    };
    let data = if args[1] == "key-check" {
        b"D13 key pair check".to_vec()
    } else {
        fs::read(&args[3])?
    };
    let note = format!("version:{version}");
    let signature = minisign::sign(Some(&pk), &sk, &data[..], Some(&note), None)?.to_string();
    let verifier = Verifier::decode(&pk.to_box()?.to_string())?;
    let sig = Signature::decode(&signature)?;
    verifier.verify(&data, &sig, true)?;
    assert_eq!(sig.trusted_comment(), note);
    assert!(verifier.verify(b"modified", &sig, true).is_err());
    if args[1] != "key-check" {
        println!("{}", STANDARD.encode(signature));
    }
    Ok(())
}
