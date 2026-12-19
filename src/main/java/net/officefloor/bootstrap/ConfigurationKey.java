package net.officefloor.bootstrap;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;
import java.util.Properties;

/**
 * <p>
 * Key checking the configuration read from its address is OfficeAssistant's
 * own, signed by the release that made this program.
 * <p>
 * Many versions of the program share a generation. Only a release asked for a
 * new key makes the next generation. A program reads only its own
 * generation's configuration, at
 * <code>https://bootstrap.officefloor.net/&lt;generation&gt;/configuration.json</code>,
 * signed with Ed25519 in <code>configuration.json.sig</code> beside it. Once a
 * newer generation is released, the older one's configuration is only the
 * word <code>upgrade</code>, so its programs ask the person to download the
 * newest. Nothing else in a file that is not signed is ever followed.
 * <p>
 * A configuration file given with <code>--config</code> is checked the same
 * way, with its signature in <code>&lt;file&gt;.sig</code>. A build other than
 * a release has its own key, generation 0, so signing is proven on every run.
 *
 * @param generation Generation of the key.
 * @param publicKey  {@link PublicKey}.
 */
public record ConfigurationKey(int generation, PublicKey publicKey) {

	/**
	 * Address of the site holding each generation's configuration.
	 */
	public static final String SITE = "https://bootstrap.officefloor.net/";

	/**
	 * Ending of the address of a configuration's signature.
	 */
	public static final String SIGNATURE_SUFFIX = ".sig";

	/**
	 * Whole text of the configuration of a generation no longer supported. It
	 * needs no signature, as all it does is ask for the newest program.
	 */
	public static final String UPGRADE = "upgrade";

	/**
	 * Where the newest program is downloaded. Built in, never read from the
	 * configuration, so no file can send the person elsewhere. On OfficeFloor's
	 * own domain, which sends it on to the release, so a new place is only a
	 * new redirect.
	 */
	public static final String DOWNLOAD = SITE + "download/";

	/**
	 * Resource holding the key, written in while building.
	 */
	private static final String RESOURCE = "configuration-key.properties";

	/**
	 * Obtains the key built into this program.
	 *
	 * @return {@link ConfigurationKey}, or <code>null</code> if built without
	 *         one.
	 */
	public static ConfigurationKey builtIn() {
		try (InputStream input = ConfigurationKey.class.getResourceAsStream(RESOURCE)) {
			if (input == null) {
				return null;
			}
			Properties properties = new Properties();
			properties.load(input);
			return of(properties.getProperty("generation", ""), properties.getProperty("publicKey", ""));
		} catch (IOException ex) {
			return null;
		}
	}

	/**
	 * Creates the key.
	 *
	 * @param generation Generation, such as <code>1</code>, or <code>0</code> for
	 *                   a build's own key.
	 * @param publicKey  Base64 of the Ed25519 public key, as X.509
	 *                   SubjectPublicKeyInfo, as
	 *                   <code>openssl pkey -pubout -outform DER</code> gives it.
	 * @return {@link ConfigurationKey}, or <code>null</code> if either is empty
	 *         or can not be read.
	 */
	public static ConfigurationKey of(String generation, String publicKey) {
		try {
			int number = Integer.parseInt(generation.strip());
			if ((number < 0) || publicKey.isBlank()) {
				return null;
			}
			PublicKey key = KeyFactory.getInstance("Ed25519")
					.generatePublic(new X509EncodedKeySpec(Base64.getDecoder().decode(publicKey.strip())));
			return new ConfigurationKey(number, key);
		} catch (IllegalArgumentException | GeneralSecurityException ex) {
			// Not a number, or not a key, so built without one
			return null;
		}
	}

	/**
	 * Address of this generation's configuration.
	 *
	 * @return Address.
	 */
	public String location() {
		return SITE + this.generation + "/configuration.json";
	}

	/**
	 * Checks the text is signed by this key.
	 *
	 * @param text      Text, as read.
	 * @param signature Base64 of the Ed25519 signature of the text's UTF-8.
	 * @return <code>true</code> if signed by this key.
	 */
	public boolean isSigned(String text, String signature) {
		if ((text == null) || (signature == null)) {
			return false;
		}
		try {
			Signature check = Signature.getInstance("Ed25519");
			check.initVerify(this.publicKey);
			check.update(text.getBytes(StandardCharsets.UTF_8));
			return check.verify(Base64.getDecoder().decode(signature.strip()));
		} catch (GeneralSecurityException | IllegalArgumentException ex) {
			return false;
		}
	}

	/**
	 * Whether the text is the notice that this program must be replaced.
	 *
	 * @param text Text, as read.
	 * @return <code>true</code> if only the word <code>upgrade</code>.
	 */
	public static boolean isUpgrade(String text) {
		return (text != null) && UPGRADE.equals(text.strip());
	}

	@Override
	public String toString() {
		return "ConfigurationKey generation " + this.generation;
	}

}
