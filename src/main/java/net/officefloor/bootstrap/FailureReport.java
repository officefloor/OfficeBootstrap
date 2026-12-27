package net.officefloor.bootstrap;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.regex.Pattern;

/**
 * <p>
 * The message shown when a step fails, for the person to paste into their AI
 * so it can help them fix it.
 * <p>
 * Nothing is sent anywhere. Personal details are removed before it is shown,
 * so the person sees exactly what they would paste.
 */
public final class FailureReport {

	/**
	 * Most lines of output given.
	 */
	public static final int MAX_LINES = 40;

	/**
	 * Email addresses.
	 */
	private static final Pattern EMAIL = Pattern.compile("[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}");

	/**
	 * Long runs of letters and numbers, such as keys and tokens.
	 */
	private static final Pattern TOKEN = Pattern.compile("[A-Za-z0-9+_=-]{32,}");

	/**
	 * Describes the computer, such as for the AI.
	 *
	 * @return Description of the system.
	 */
	public static String describeComputer() {
		long memory = Runtime.getRuntime().maxMemory();
		String total = "";
		try {
			if (java.lang.management.ManagementFactory
					.getOperatingSystemMXBean() instanceof com.sun.management.OperatingSystemMXBean os) {
				memory = os.getTotalMemorySize();
				total = ", " + (memory / (1024L * 1024 * 1024)) + " GB memory";
			}
		} catch (Throwable ex) {
			// Memory is only helpful
		}
		return System.getProperty("os.name", "") + " " + System.getProperty("os.version", "") + ", "
				+ System.getProperty("os.arch", "") + total;
	}

	/**
	 * Removes personal details.
	 *
	 * @param text  Text.
	 * @param home  Person's home folder.
	 * @param names Person's names, such as their full name and their login on
	 *              the computer.
	 * @return Text without personal details.
	 */
	public static String redact(String text, String home, String... names) {
		String redacted = text;
		if ((home != null) && (home.length() > 1)) {
			redacted = redacted.replace(home, "~");
		}
		redacted = EMAIL.matcher(redacted).replaceAll("<email>");
		redacted = TOKEN.matcher(redacted).replaceAll("<hidden>");
		// The longest first, so a full name is removed whole before its login
		List<String> longestFirst = new ArrayList<>(Arrays.asList(names));
		longestFirst.sort((a, b) -> Integer.compare(length(b), length(a)));
		for (String name : longestFirst) {
			if ((name != null) && (name.length() >= 3)) {
				redacted = redacted.replaceAll("(?<![\\p{L}\\p{N}])" + Pattern.quote(name) + "(?![\\p{L}\\p{N}])",
						"<you>");
			}
		}
		return redacted;
	}

	private static int length(String name) {
		return (name == null) ? 0 : name.length();
	}

	/**
	 * Creates the message.
	 *
	 * @param failure  {@link StepFailure}.
	 * @param computer Description of the computer.
	 * @param home     Person's home folder.
	 * @param names    Person's names, such as their full name and their login on
	 *                 the computer.
	 * @return Message to paste into the AI.
	 */
	public static String create(StepFailure failure, String computer, String home, String... names) {
		StringBuilder message = new StringBuilder();
		message.append("I'm setting up Office Assistant and a step failed. Please help me fix it.\n");
		message.append("I'm not technical, so explain each step plainly, and tell me before changing anything.\n\n");
		message.append("Step:      ").append(failure.getStep()).append('\n');
		message.append("Problem:   ").append(failure.getMessage()).append('\n');
		message.append("Computer:  ").append(computer).append('\n');
		message.append("Program:   Office Assistant ").append(Version.get()).append('\n');
		if (!failure.getCommand().isEmpty()) {
			message.append("Ran:       ").append(failure.getCommand()).append('\n');
		}
		CommandRunner.Result result = failure.getResult();
		if (result != null) {
			message.append("Result:    ").append((result.exitStatus() == CommandRunner.NOT_RUN)
					? "could not run, or did not finish in time"
					: "exit status " + result.exitStatus()).append('\n');
			List<String> lines = new ArrayList<>();
			for (String output : new String[] { result.output(), result.errorOutput() }) {
				if (!output.isBlank()) {
					lines.addAll(Arrays.asList(output.split("\\R")));
				}
			}
			if (!lines.isEmpty()) {
				List<String> last = lines.subList(Math.max(0, lines.size() - MAX_LINES), lines.size());
				message.append("Output (last ").append(last.size()).append(" lines):\n");
				for (String line : last) {
					message.append("  ").append(line).append('\n');
				}
			}
		}
		if (!failure.getKnownCauses().isEmpty()) {
			message.append("Known causes for this step:\n");
			for (String cause : failure.getKnownCauses()) {
				message.append("  ").append(cause).append('\n');
			}
		}
		message.append("When fixed, I'll run Office Assistant again. It carries on from this step.\n");
		return redact(message.toString(), home, names);
	}

	/**
	 * All access via static methods.
	 */
	private FailureReport() {
	}

}
