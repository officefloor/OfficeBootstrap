package net.officefloor.bootstrap;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.ByteArrayOutputStream;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;

import org.junit.jupiter.api.Test;

/**
 * Tests the {@link OfficeBootstrap}.
 */
public class OfficeBootstrapTest {

	private final ByteArrayOutputStream output = new ByteArrayOutputStream();

	private final PrintStream out = new PrintStream(this.output, true, StandardCharsets.UTF_8);

	private String output() {
		return this.output.toString(StandardCharsets.UTF_8);
	}

	@Test
	public void version() {
		int status = new OfficeBootstrap(ContainerEngineTest.answering(), this.out).run("--version");
		assertEquals(OfficeBootstrap.SUCCESS, status);
		String version = this.output().trim();
		assertNotEquals(Version.UNKNOWN, version, "Version should be written in while building");
		assertEquals(Version.get(), version);
	}

	@Test
	public void engineRunning() {
		int status = new OfficeBootstrap(ContainerEngineTest.answering("podman"), this.out).run();
		assertEquals(OfficeBootstrap.SUCCESS, status);
		assertTrue(this.output().contains("Podman is running"), "Should say engine found: " + this.output());
	}

	@Test
	public void noEngine() {
		int status = new OfficeBootstrap(ContainerEngineTest.answering(), this.out).run();
		assertEquals(OfficeBootstrap.NO_ENGINE, status);
		assertTrue(this.output().contains("No container engine is running"), "Should say none found: " + this.output());
	}

}
