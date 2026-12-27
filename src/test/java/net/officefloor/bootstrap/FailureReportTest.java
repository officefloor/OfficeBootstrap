package net.officefloor.bootstrap;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import java.util.stream.Collectors;
import java.util.stream.IntStream;

import org.junit.jupiter.api.Test;

/**
 * Tests the {@link FailureReport}.
 */
public class FailureReportTest {

	@Test
	public void redacts() {
		String text = "Failed in /home/jsmith/.officefloor/dev for jsmith, mail jane.smith@example.com, "
				+ "token ghp_aB3dE6gH9jK2mN5pQ8sT1vW4yZ7bC0dF3gH6";
		String redacted = FailureReport.redact(text, "/home/jsmith", "jsmith");
		assertEquals("Failed in ~/.officefloor/dev for <you>, mail <email>, token <hidden>", redacted);
	}

	@Test
	public void redactsTheFullName() {
		// As the command starting OfficeAssistant gives it to the container
		String text = "docker run --env OFFICEASSISTANT_PERSON_LOGIN=jsmith --env OFFICEASSISTANT_PERSON_NAME=José Smith";
		String redacted = FailureReport.redact(text, "/home/jsmith", "jsmith", "José Smith");
		assertFalse(redacted.contains("jsmith"), redacted);
		assertFalse(redacted.contains("José"), redacted);
		assertFalse(redacted.contains("Smith"), redacted);

		// The full name whole, wherever it is
		assertEquals("Set up for <you>.", FailureReport.redact("Set up for José Smith.", "/home/jsmith", "jsmith",
				"José Smith"));
	}

	@Test
	public void shortUserNameNotReplaced() {
		assertEquals("an ad", FailureReport.redact("an ad", "/home/an", "an"), "Too short to replace safely");
	}

	@Test
	public void message() {
		String output = IntStream.rangeClosed(1, 60).mapToObj((i) -> "line " + i).collect(Collectors.joining("\n"));
		StepFailure failure = new StepFailure("Install Podman", "A command did not succeed",
				"sudo apt-get install -y podman", new CommandRunner.Result(100, output, "E: Unable to locate package"),
				List.of("Only Debian and Ubuntu so far."));
		String message = FailureReport.create(failure, "Linux 6.8, amd64", "/home/jsmith", "jsmith");
		assertTrue(message.startsWith("I'm setting up Office Assistant and a step failed."), message);
		assertTrue(message.contains("tell me before changing anything"), message);
		assertTrue(message.contains("Step:      Install Podman"), message);
		assertTrue(message.contains("Ran:       sudo apt-get install -y podman"), message);
		assertTrue(message.contains("Result:    exit status 100"), message);
		assertTrue(message.contains("Output (last 40 lines):"), message);
		assertFalse(message.contains("line 21\n"), "Only the last lines: " + message);
		assertTrue(message.contains("line 60"), message);
		assertTrue(message.contains("E: Unable to locate package"), message);
		assertTrue(message.contains("Only Debian and Ubuntu so far."), message);
		assertTrue(message.contains("It carries on from this step."), message);
	}

	@Test
	public void messageWithoutCommand() {
		String message = FailureReport.create(new StepFailure("Read the setup instructions", "Not connected"),
				"Linux", "/home/me", "me");
		assertFalse(message.contains("Ran:"), message);
		assertFalse(message.contains("Result:"), message);
	}

}
