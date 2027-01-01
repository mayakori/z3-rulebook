use base64::{engine::general_purpose::STANDARD, Engine};
use minisign::{KeyPair, PublicKey, PublicKeyBox, SecretKeyBox};
use minisign_verify::{PublicKey as Verifier, Signature};
use std::{env, fs};

fn public_key() -> Result<String, Box<dyn std::error::Error>> {
    let value = include_str!("../../../../src-tauri/updater.pub").trim();
    Ok(String::from_utf8(STANDARD.decode(value)?)?)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = env::args().collect();
    let version = semver::Version::parse(&args[2])?;
    let note = format!("version:{version}");
    if args[1] == "verify" {
        let signature = fs::read_to_string(&args[4])?;
        let text = String::from_utf8(STANDARD.decode(signature.trim())?)?;
        let sig = Signature::decode(&text)?;
        Verifier::decode(&public_key()?)?.verify(&fs::read(&args[3])?, &sig, true)?;
        if sig.trusted_comment() != note {
            return Err("Signature version mismatch".into());
        }
        return Ok(());
    }
    let (pk, sk) = match args[1].as_str() {
        "preview" => {
            let KeyPair { pk, sk } = KeyPair::generate_unencrypted_keypair()?;
            (pk, sk)
        }
        "release" | "key-check" => {
            let password = env::var("TAURI_SIGNING_PRIVATE_KEY_PASSWORD")?;
            if password.is_empty() {
                return Err("Missing signing password".into());
            }
            let input = env::var("TAURI_SIGNING_PRIVATE_KEY")?;
            let private = String::from_utf8(STANDARD.decode(input.trim())?)?;
            (
                PublicKey::from_box(PublicKeyBox::from_string(&public_key()?)?)?,
                SecretKeyBox::from_string(&private)?.into_secret_key(Some(password))?,
            )
        }
        _ => return Err("invalid mode".into()),
    };
    let data = if args[1] == "key-check" {
        b"D13 key pair check".to_vec()
    } else {
        fs::read(&args[3])?
    };
    let signature = minisign::sign(Some(&pk), &sk, &data[..], Some(&note), None)?.to_string();
    let verifier = Verifier::decode(&pk.to_box()?.to_string())?;
    let sig = Signature::decode(&signature)?;
    verifier.verify(&data, &sig, true)?;
    assert_eq!(sig.trusted_comment(), note);
    assert!(verifier.verify(b"modified", &sig, true).is_err());
    if args[1] != "key-check" {
        let encoded = STANDARD.encode(signature);
        if args[1] == "release" {
            fs::write(&args[4], encoded)?;
        } else {
            println!("{encoded}");
        }
    }
    Ok(())
}
