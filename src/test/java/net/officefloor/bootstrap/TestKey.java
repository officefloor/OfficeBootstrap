package net.officefloor.bootstrap;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.Base64;

/**
 * The build's key, put in place by {@link BuildKey}, signing as the Site
 * workflow does, and another key, as someone else's.
 */
public final class TestKey {

	/**
	 * Folder of the build's own key.
	 */
	private static final Path FOLDER = Path.of("target/configuration-key");

	private static final PrivateKey PRIVATE = readPrivate();

	private static final KeyPair OTHER = generate();

	private static PrivateKey readPrivate() {
		try {
			String pem = Files.readString(FOLDER.resolve("private.pem")).replaceAll("-----[A-Z ]+-----", "")
					.replaceAll("\\s", "");
			return KeyFactory.getInstance("Ed25519")
					.generatePrivate(new PKCS8EncodedKeySpec(Base64.getDecoder().decode(pem)));
		} catch (IOException ex) {
			throw new UncheckedIOException("Build with Maven first, which makes the build's own key", ex);
		} catch (GeneralSecurityException ex) {
			throw new IllegalStateException(ex);
		}
	}

	private static KeyPair generate() {
		try {
			return KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
		} catch (GeneralSecurityException ex) {
			throw new IllegalStateException(ex);
		}
	}

	/**
	 * Base64 of the public key, as the build is given it.
	 *
	 * @return Base64 of the public key.
	 */
	public static String publicKey() {
		try {
			return Files.readString(FOLDER.resolve("public.txt")).strip();
		} catch (IOException ex) {
			throw new UncheckedIOException(ex);
		}
	}

	/**
	 * Obtains the key, as built into the program.
	 *
	 * @return {@link ConfigurationKey}.
	 */
	public static ConfigurationKey key() {
		return ConfigurationKey.builtIn();
	}

	/**
	 * Signs the configuration file, into <code>&lt;file&gt;.sig</code> beside it.
	 *
	 * @param file Configuration file.
	 * @return The file.
	 */
	public static Path signFile(Path file) {
		try {
			Files.writeString(Path.of(file + ".sig"), sign(Files.readString(file)));
			return file;
		} catch (IOException ex) {
			throw new UncheckedIOException(ex);
		}
	}

	/**
	 * Signs the text.
	 *
	 * @param text Text.
	 * @return Base64 of the signature.
	 */
	public static String sign(String text) {
		return sign(PRIVATE, text);
	}

	/**
	 * Signs the text with another key, as someone else would.
	 *
	 * @param text Text.
	 * @return Base64 of the signature.
	 */
	public static String signByOther(String text) {
		return sign(OTHER.getPrivate(), text);
	}

	private static String sign(PrivateKey key, String text) {
		try {
			Signature signature = Signature.getInstance("Ed25519");
			signature.initSign(key);
			signature.update(text.getBytes(StandardCharsets.UTF_8));
			return Base64.getEncoder().encodeToString(signature.sign());
		} catch (GeneralSecurityException ex) {
			throw new IllegalStateException(ex);
		}
	}

	/**
	 * All access via static methods.
	 */
	private TestKey() {
	}

}
