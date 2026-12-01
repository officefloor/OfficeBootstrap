package net.officefloor.bootstrap;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Optional;
import java.util.Set;

import org.junit.jupiter.api.Test;

/**
 * Tests the {@link ContainerEngine}.
 */
public class ContainerEngineTest {

	/**
	 * Creates a {@link CommandRunner} where only the given programs answer.
	 *
	 * @param running Programs that answer.
	 * @return {@link CommandRunner}.
	 */
	static CommandRunner answering(String... running) {
		Set<String> programs = Set.of(running);
		return (command) -> programs.contains(command[0]) ? 0 : CommandRunner.NOT_RUN;
	}

	@Test
	public void noEngine() {
		assertTrue(ContainerEngine.findRunning(answering()).isEmpty(), "Should find no engine");
	}

	@Test
	public void podman() {
		assertEquals(Optional.of(ContainerEngine.PODMAN), ContainerEngine.findRunning(answering("podman")));
	}

	@Test
	public void docker() {
		assertEquals(Optional.of(ContainerEngine.DOCKER), ContainerEngine.findRunning(answering("docker")));
	}

	@Test
	public void preferPodman() {
		assertEquals(Optional.of(ContainerEngine.PODMAN), ContainerEngine.findRunning(answering("docker", "podman")));
	}

	@Test
	public void installedButNotRunning() {
		CommandRunner stopped = (command) -> 1;
		assertTrue(ContainerEngine.findRunning(stopped).isEmpty(), "Engine not answering is not running");
	}

	@Test
	public void asksForVersion() {
		String[][] asked = new String[1][];
		ContainerEngine.DOCKER.isRunning((command) -> {
			asked[0] = command;
			return 0;
		});
		assertEquals("docker version", String.join(" ", asked[0]));
	}

}
