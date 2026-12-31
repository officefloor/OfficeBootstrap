package net.officefloor.bootstrap;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicLong;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import net.officefloor.bootstrap.CommandRunner.Command;
import net.officefloor.bootstrap.CommandRunner.Mode;
import net.officefloor.bootstrap.CommandRunner.Result;
import net.officefloor.bootstrap.Configuration.Step;

/**
 * Tests a long step is seen to move: how much is downloaded, and what an
 * installer writes.
 */
public class StepProgressTest {

	@TempDir
	private Path folder;

	@Test
	public void downloadSaysHowMuchAndHowLongIsLeft() {
		ScriptedPerson person = new ScriptedPerson();
		AtomicLong clock = new AtomicLong();
		DownloadProgress progress = new DownloadProgress(person, clock::get);
		progress.downloaded(0, 600_000_000);
		clock.set(Duration.ofSeconds(60).toNanos());
		progress.downloaded(150_000_000, 600_000_000);
		clock.set(Duration.ofSeconds(200).toNanos());
		progress.downloaded(500_000_000, 600_000_000);

		// Trying again starts the time again too
		progress.downloaded(0, 600_000_000);
		progress.downloaded(3_000_000, 600_000_000);
		progress.downloaded(4_000_000, 0);
		assertEquals(List.of("0/600000000 Downloaded 0 MB of 600 MB",
				"150000000/600000000 Downloaded 150 MB of 600 MB, about 3 minutes left",
				"500000000/600000000 Downloaded 500 MB of 600 MB, less than a minute left",
				"0/600000000 Downloaded 0 MB of 600 MB", "3000000/600000000 Downloaded 3 MB of 600 MB",
				"0/0 Downloaded 4 MB"), person.stepReports);
	}

	/** Stays while the installer writes, and goes once it ends, even if it fails. */
	@Test
	public void saysToLookForTheInstallersWindow() {
		for (int exitStatus : new int[] { 0, 1 }) {
			ScriptedPerson person = new ScriptedPerson();
			FakeComputer computer = new FakeComputer().answer("installer", () -> new Result(exitStatus, "Unpacking", ""));
			StepRunner runner = new StepRunner(computer, null, null, person);
			Step step = new Step(Step.RUN, Map.of(Step.RUN, List.of("installer"), "interactive", true));
			try {
				runner.run("Install", List.of(step), new Placeholders(), List.of(), List.of());
			} catch (StepFailure ex) {
				assertEquals(1, exitStatus);
			}
			assertEquals(List.of("0/0 ", "ELSEWHERE: " + StepRunner.ELSEWHERE, "0/0 Unpacking", "ELSEWHERE: "),
					person.stepReports);
		}
	}

	/** Runs real Java, so the same on every system. */
	@Test
	public void eachLineWrittenIsGiven() throws Exception {
		Path source = this.folder.resolve("Writes.java");
		java.nio.file.Files.writeString(source, """
				public class Writes {
					public static void main(String[] args) {
						System.out.print("\\u001B[32mfirst\\u001B[0m\\n\\n10%\\r20%\\nlast");
					}
				}
				""");
		for (Mode mode : List.of(Mode.CAPTURE, Mode.INTERACTIVE)) {
			List<String> lines = new CopyOnWriteArrayList<>();
			Result result = new ProcessCommandRunner().run(
					new Command(List.of(Path.of(System.getProperty("java.home"), "bin", "java").toString(),
							source.toString()), null, Duration.ofMinutes(1), mode),
					lines::add);
			assertTrue(result.isSuccess(), result.toString());
			assertEquals(List.of("first", "10%", "20%", "last"), lines, mode.toString());
		}
	}

}
