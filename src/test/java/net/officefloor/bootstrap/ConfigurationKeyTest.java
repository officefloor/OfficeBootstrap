package net.officefloor.bootstrap;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Base64;

import org.junit.jupiter.api.Test;

/**
 * Tests {@link ConfigurationKey}.
 */
public class ConfigurationKeyTest {

	@Test
	public void location() {
		assertEquals("https://bootstrap.officefloor.net/3/configuration.json",
				ConfigurationKey.of("3", TestKey.publicKey()).location());
	}

	@Test
	public void builtIn() {
		assertEquals(ConfigurationKey.of("0", TestKey.publicKey()).publicKey(), ConfigurationKey.builtIn().publicKey(),
				"The build's key, from BuildKey");
	}

	@Test
	public void downloadOnOwnDomain() {
		assertEquals("https://bootstrap.officefloor.net/download/", ConfigurationKey.DOWNLOAD);
	}

	@Test
	public void signed() {
		assertTrue(TestKey.key().isSigned("{}", TestKey.sign("{}")));
	}

	@Test
	public void signatureWithNewLine() {
		assertTrue(TestKey.key().isSigned("{}", TestKey.sign("{}") + "\n"));
	}

	@Test
	public void changed() {
		assertFalse(TestKey.key().isSigned("{ }", TestKey.sign("{}")));
	}

	@Test
	public void signedByOther() {
		assertFalse(TestKey.key().isSigned("{}", TestKey.signByOther("{}")));
	}

	@Test
	public void notSignature() {
		assertFalse(TestKey.key().isSigned("{}", "not base64!"));
		assertFalse(TestKey.key().isSigned("{}", Base64.getEncoder().encodeToString(new byte[64])));
		assertFalse(TestKey.key().isSigned("{}", null));
	}

	@Test
	public void builtWithout() {
		assertNull(ConfigurationKey.of("", ""));
		assertNull(ConfigurationKey.of("${configuration.generation}", "${configuration.publicKey}"));
		assertNull(ConfigurationKey.of("-1", TestKey.publicKey()));
		assertNull(ConfigurationKey.of("1", "not a key"));
	}

	@Test
	public void upgrade() {
		assertTrue(ConfigurationKey.isUpgrade("upgrade"));
		assertTrue(ConfigurationKey.isUpgrade("upgrade\n"));
		assertFalse(ConfigurationKey.isUpgrade("{\"upgrade\": true}"));
		assertFalse(ConfigurationKey.isUpgrade(null));
	}

}
