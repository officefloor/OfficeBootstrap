package net.officefloor.bootstrap;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.io.File;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * Tests the {@link ProcessCommandRunner}.
 */
public class ProcessCommandRunnerTest {

	@Test
	public void findsProgramsBesideTheOneRun(@TempDir Path folder) {
		String program = folder.resolve("docker").toString();

		// Last, so nothing already found changes
		Map<String, String> environment = new HashMap<>(Map.of("PATH", "before"));
		ProcessCommandRunner.findBeside(program, environment);
		assertEquals(Map.of("PATH", "before" + File.pathSeparator + folder), environment);

		// As Windows names it
		environment = new HashMap<>(Map.of("Path", "before"));
		ProcessCommandRunner.findBeside(program, environment);
		assertEquals(Map.of("Path", "before" + File.pathSeparator + folder), environment);

		environment = new HashMap<>();
		ProcessCommandRunner.findBeside(program, environment);
		assertEquals(Map.of("PATH", folder.toString()), environment);
	}

	@Test
	public void programOnThePathChangesNothing() {
		Map<String, String> environment = new HashMap<>(Map.of("PATH", "before"));
		ProcessCommandRunner.findBeside("docker", environment);
		assertEquals(Map.of("PATH", "before"), environment);
	}

}
