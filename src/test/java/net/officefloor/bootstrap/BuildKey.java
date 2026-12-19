package net.officefloor.bootstrap;

import java.io.IOException;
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
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;

/**
 * <p>
 * Gives a build the configuration's key, run by Maven before the tests.
 * <p>
 * The key pair is in <code>target/configuration-key</code>, cleared with the
 * build. For a release, CI puts its generation's key pair there from the
 * secret, and gives its generation and public key, which must match. Any other
 * build, such as on this computer, makes a key pair of its own there, as
 * generation 0. Either way it signs the configurations kept here, so the
 * program checks a signature on every run, and a release is tested with the
 * key it is released with.
 * <p>
 * Also run as a single file, to sign another configuration with the build's
 * key, as the end to end tests and <code>try.sh</code> do:
 *
 * <pre>
 * java src/test/java/net/officefloor/bootstrap/BuildKey.java sign --target=target configuration.json
 * </pre>
 *
 * Holds only the build's own key, never one people's programs trust.
 */
public final class BuildKey {

	/**
	 * Generation of a build's own key, which no published configuration has.
	 */
	public static final String LOCAL_GENERATION = "0";

	/**
	 * Runs it.
	 *
	 * @param args <code>key</code> or <code>sign</code>, then the options and
	 *             the configurations to sign.
	 * @throws Exception If fails.
	 */
	public static void main(String... args) throws Exception {
		String mode = args[0];
		Path target = null;
		String generation = "";
		String publicKey = "";
		List<Path> files = new ArrayList<>();
		for (int i = 1; i < args.length; i++) {
			String arg = args[i];
			if (arg.startsWith("--target=")) {
				target = Path.of(arg.substring("--target=".length()));
			} else if (arg.startsWith("--generation=")) {
				generation = arg.substring("--generation=".length()).strip();
			} else if (arg.startsWith("--public-key=")) {
				publicKey = arg.substring("--public-key=".length()).strip();
			} else {
				files.add(Path.of(arg));
			}
		}
		if (target == null) {
			throw new IllegalArgumentException("--target=<folder> is needed");
		}
		Path folder = target.resolve("configuration-key");
		switch (mode) {
		case "key" -> {
			String pair = ownPublicKey(folder);
			if (publicKey.isEmpty()) {
				generation = LOCAL_GENERATION;
				System.out.println("Configuration's key: this build's own, in " + folder);
			} else if (!publicKey.equals(pair)) {
				throw new IllegalStateException("The key pair in " + folder + " is not the public key given");
			} else {
				System.out.println("Configuration's key: generation " + generation + ", as released");
			}
			writeBuiltIn(target, generation, pair);
			for (Path file : files) {
				if (Files.isRegularFile(file)) {
					sign(folder, file);
				}
			}
		}
		case "sign" -> {
			for (Path file : files) {
				sign(folder, file);
			}
		}
		default -> throw new IllegalArgumentException("key or sign, not " + mode);
		}
	}

	/**
	 * Obtains the public key of the key pair, making a pair of the build's own
	 * if there is none yet, such as after a clean.
	 */
	private static String ownPublicKey(Path folder) throws IOException, GeneralSecurityException {
		Path publicFile = folder.resolve("public.txt");
		Path privateFile = folder.resolve("private.pem");
		if (Files.isRegularFile(publicFile) && Files.isRegularFile(privateFile)) {
			return Files.readString(publicFile, StandardCharsets.UTF_8).strip();
		}
		KeyPair pair = KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
		Files.createDirectories(folder);
		Files.writeString(privateFile,
				"-----BEGIN PRIVATE KEY-----\n"
						+ Base64.getMimeEncoder(64, new byte[] { '\n' }).encodeToString(pair.getPrivate().getEncoded())
						+ "\n-----END PRIVATE KEY-----\n",
				StandardCharsets.UTF_8);
		String publicKey = Base64.getEncoder().encodeToString(pair.getPublic().getEncoded());
		Files.writeString(publicFile, publicKey + "\n", StandardCharsets.UTF_8);
		return publicKey;
	}

	/**
	 * Writes the key the program has built in.
	 */
	private static void writeBuiltIn(Path target, String generation, String publicKey) throws IOException {
		Path file = target.resolve("classes/net/officefloor/bootstrap/configuration-key.properties");
		Files.createDirectories(file.getParent());
		Files.writeString(file, "generation=" + generation + "\npublicKey=" + publicKey + "\n",
				StandardCharsets.UTF_8);
	}

	/**
	 * Signs the configuration with the build's own key, into
	 * <code>&lt;file&gt;.sig</code> beside it.
	 */
	private static void sign(Path folder, Path file) throws IOException, GeneralSecurityException {
		Path privateFile = folder.resolve("private.pem");
		if (!Files.isRegularFile(privateFile)) {
			throw new IOException("No key of this build to sign with, in " + folder + ". Build first.");
		}
		String pem = Files.readString(privateFile, StandardCharsets.UTF_8).replaceAll("-----[A-Z ]+-----", "")
				.replaceAll("\\s", "");
		PrivateKey key = KeyFactory.getInstance("Ed25519")
				.generatePrivate(new PKCS8EncodedKeySpec(Base64.getDecoder().decode(pem)));
		Signature signature = Signature.getInstance("Ed25519");
		signature.initSign(key);
		signature.update(Files.readAllBytes(file));
		Files.writeString(Path.of(file + ".sig"),
				Base64.getEncoder().encodeToString(signature.sign()), StandardCharsets.UTF_8);
	}

	/**
	 * All access via static methods.
	 */
	private BuildKey() {
	}

}
