package net.officefloor.bootstrap;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;

/**
 * Tests {@link Placeholders}.
 */
public class PlaceholdersTest {

	private final Placeholders placeholders = new Placeholders().put("home", "/home/me").put("engine", "podman")
			.put("mcp.command", List.of("podman", "exec", "-i", "officeassistant", "mcp"))
			.put("none", List.of());

	@Test
	public void text() {
		assertEquals("/home/me/.officefloor/dev", this.placeholders.expand("{home}/.officefloor/dev"));
		assertEquals("no placeholders", this.placeholders.expand("no placeholders"));
	}

	@Test
	public void missing() {
		assertThrows(IllegalArgumentException.class, () -> this.placeholders.expand("{unknown}"));
		assertThrows(IllegalArgumentException.class, () -> this.placeholders.expand("{mcp.command}"),
				"A list is not text");
	}

	@Test
	public void splicesLists() {
		assertEquals(List.of("claude", "mcp", "add", "x", "--", "podman", "exec", "-i", "officeassistant", "mcp"),
				this.placeholders.expand(List.of("claude", "mcp", "add", "x", "--", "{mcp.command...}")));
		assertEquals(List.of("run", "image"), this.placeholders.expand(List.of("run", "{none...}", "image")));
	}

	@Test
	public void json() {
		Object expanded = this.placeholders
				.expandJson(Map.of("{engine}", Map.of("command", "{engine}", "args", List.of("{mcp.command...}", "x"))));
		assertEquals(Map.of("podman", Map.of("command", "podman", "args",
				List.of("podman", "exec", "-i", "officeassistant", "mcp", "x"))), expanded);
	}

	@Test
	public void copyIsSeparate() {
		Placeholders copy = this.placeholders.copy().put("download", "/tmp/file");
		assertEquals("/tmp/file", copy.expand("{download}"));
		assertThrows(IllegalArgumentException.class, () -> this.placeholders.expand("{download}"));
	}

}
