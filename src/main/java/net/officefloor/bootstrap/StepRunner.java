package net.officefloor.bootstrap;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import net.officefloor.bootstrap.CommandRunner.Command;
import net.officefloor.bootstrap.CommandRunner.Mode;
import net.officefloor.bootstrap.Configuration.Step;

/**
 * Runs the steps of the configuration. Only the step types this program knows
 * can run, so the configuration is data, never a script.
 */
public class StepRunner {

	/**
	 * Longest a step's command may take unless it says otherwise.
	 */
	public static final Duration DEFAULT_TIMEOUT = Duration.ofMinutes(30);

	/**
	 * Said while an installer with windows of its own runs. The browser is in
	 * front of them, so the person would wait on a button they can not see.
	 */
	public static final String ELSEWHERE = "The installer may be waiting for you in another window, hidden behind this one. "
			+ "Make this window smaller, or look for a new icon at the bottom of your screen, and answer what it asks.";

	/**
	 * {@link CommandRunner}.
	 */
	private final CommandRunner commands;

	/**
	 * {@link Downloader}.
	 */
	private final Downloader downloader;

	/**
	 * {@link Readiness}.
	 */
	private final Readiness readiness;

	/**
	 * {@link Person}.
	 */
	private final Person person;

	/**
	 * Instantiate.
	 *
	 * @param commands   {@link CommandRunner}.
	 * @param downloader {@link Downloader}.
	 * @param readiness  {@link Readiness}.
	 * @param person     {@link Person}.
	 */
	public StepRunner(CommandRunner commands, Downloader downloader, Readiness readiness, Person person) {
		this.commands = commands;
		this.downloader = downloader;
		this.readiness = readiness;
		this.person = person;
	}

	/**
	 * Runs steps.
	 *
	 * @param what         What the steps do, in plain words, such as "Install
	 *                     Podman".
	 * @param steps        Steps.
	 * @param placeholders {@link Placeholders}. A download adds
	 *                     <code>{download}</code>.
	 * @param allowedHosts Hosts downloads may come from.
	 * @param knownCauses  Known causes of failure, given to the AI.
	 * @throws StepFailure If a step fails.
	 */
	@SuppressWarnings("unchecked")
	public void run(String what, List<Step> steps, Placeholders placeholders, List<String> allowedHosts,
			List<String> knownCauses) throws StepFailure {
		for (Step step : steps) {
			Map<String, Object> values = step.values();
			try {
				switch (step.type()) {
				case Step.TELL -> this.person.tell(placeholders.expand((String) values.get(Step.TELL)));

				case Step.DOWNLOAD -> {
					String url = placeholders.expand((String) values.get(Step.DOWNLOAD));
					String sha256 = (String) values.getOrDefault("sha256", "");
					try {
						Path file = this.downloader.download(url, allowedHosts, sha256,
								new DownloadProgress(this.person, System::nanoTime));
						placeholders.put("download", file.toString());
					} catch (Downloader.DownloadException ex) {
						throw new StepFailure(what, ex.getMessage(), "", null, knownCauses);
					}
				}

				case Step.RUN -> {
					Command command = new Command(placeholders.expand((List<String>) values.get(Step.RUN)),
							directory(values, placeholders), timeout(values),
							Boolean.TRUE.equals(values.get("interactive")) ? Mode.INTERACTIVE
									: Boolean.TRUE.equals(values.get("detached")) ? Mode.DETACHED : Mode.CAPTURE);
					boolean isInteractive = (command.mode() == Mode.INTERACTIVE);
					this.person.stepProgress("", 0, 0);
					if (isInteractive) {
						this.person.lookElsewhere(ELSEWHERE);
					}
					CommandRunner.Result result;
					try {
						result = this.commands.run(command, (line) -> this.person.stepProgress(line, 0, 0));
					} finally {
						if (isInteractive) {
							this.person.lookElsewhere("");
						}
					}
					if (!result.isSuccess()) {
						String status = String.valueOf(result.exitStatus());
						if (status.equals(String.valueOf(values.get(Step.RESTART)))) {
							throw new RestartNeeded(what, command.describe(), result, knownCauses);
						}
						if (values.get(Step.GUIDES) instanceof Map<?, ?> guides
								&& guides.get(status) instanceof Map<?, ?> guide) {
							// Not knowing the computer still gives the general guide
							CommandRunner.Result computer = this.commands.run(
									new Command((List<String>) guide.get("computer"), null, Duration.ofMinutes(1), Mode.CAPTURE));
							throw new GuideNeeded(what, Guide.create((Map<String, Object>) guide,
									computer.isSuccess() ? computer.output() : ""), knownCauses);
						}
						if (values.get(Step.PROBLEMS) instanceof Map<?, ?> problems
								&& problems.get(status) instanceof String problem) {
							throw new StepFailure(what, problem, "", null, knownCauses);
						}
						throw new StepFailure(what, "A command did not succeed", command.describe(), result,
								knownCauses);
					}
				}

				case Step.WAIT -> {
					Map<String, Object> wait = (Map<String, Object>) values.get(Step.WAIT);
					Duration timeout = timeout(wait);
					Instant giveUp = Instant.now().plus(timeout);
					boolean isDone = false;
					while (!isDone) {
						if (wait.containsKey("url")) {
							isDone = this.readiness.isAnswering(placeholders.expand((String) wait.get("url")));
						} else {
							isDone = this.commands.run(new Command(
									placeholders.expand((List<String>) wait.get("command")),
									directory(wait, placeholders), Duration.ofMinutes(1), Mode.CAPTURE)).isSuccess();
						}
						if (!isDone) {
							if (Instant.now().isAfter(giveUp)) {
								throw new StepFailure(what, "Still not ready after " + timeout.toSeconds() + " seconds",
										"", null, knownCauses);
							}
							pause();
						}
					}
				}

				case Step.MERGE_JSON -> {
					Map<String, Object> merge = (Map<String, Object>) values.get(Step.MERGE_JSON);
					mergeJson(Path.of(placeholders.expand((String) merge.get("file"))),
							placeholders.expand((List<String>) merge.get("path")),
							placeholders.expandJson(merge.get("value")));
				}

				default -> throw new StepFailure(what, "Unknown step " + step.type());
				}
			} catch (IllegalArgumentException ex) {
				// Such as a placeholder without a value: a mistake in the configuration
				throw new StepFailure(what, "The setup instructions have a mistake: " + ex.getMessage());
			}
		}
	}

	private static Path directory(Map<String, Object> values, Placeholders placeholders) {
		Object directory = values.get("directory");
		return (directory instanceof String text) ? Path.of(placeholders.expand(text)) : null;
	}

	private static Duration timeout(Map<String, Object> values) {
		Object seconds = values.get("timeoutSeconds");
		return (seconds instanceof Long number) ? Duration.ofSeconds(number) : DEFAULT_TIMEOUT;
	}

	private static void pause() throws StepFailure {
		try {
			Thread.sleep(1000);
		} catch (InterruptedException ex) {
			Thread.currentThread().interrupt();
			throw new StepFailure("Waiting", "Stopped");
		}
	}

	/**
	 * Merges a value into a JSON file, creating it if needed and keeping all
	 * else in it.
	 *
	 * @param file  JSON file.
	 * @param path  Names leading to where the value goes.
	 * @param value Value.
	 * @throws StepFailure If the file can not be read or written.
	 */
	@SuppressWarnings("unchecked")
	public static void mergeJson(Path file, List<String> path, Object value) throws StepFailure {
		String what = "Update " + file.getFileName();
		try {
			Map<String, Object> root = new LinkedHashMap<>();
			if (Files.isRegularFile(file)) {
				String existing = Files.readString(file, StandardCharsets.UTF_8);
				if (!existing.isBlank()) {
					Object read = Json.read(existing);
					if (!(read instanceof Map)) {
						throw new StepFailure(what, file + " does not hold a JSON object, so was left alone");
					}
					root = (Map<String, Object>) read;
				}
			}
			Map<String, Object> parent = root;
			for (int i = 0; i < path.size() - 1; i++) {
				Object child = parent.get(path.get(i));
				if (!(child instanceof Map)) {
					child = new LinkedHashMap<String, Object>();
					parent.put(path.get(i), child);
				}
				parent = (Map<String, Object>) child;
			}
			parent.put(path.get(path.size() - 1), value);
			Files.createDirectories(file.toAbsolutePath().getParent());
			Files.writeString(file, Json.write(root), StandardCharsets.UTF_8);
		} catch (IOException ex) {
			throw new StepFailure(what, "Could not write " + file + ": " + ex.getMessage());
		} catch (Json.JsonException ex) {
			throw new StepFailure(what, file + " is not valid JSON, so was left alone: " + ex.getMessage());
		}
	}

}
