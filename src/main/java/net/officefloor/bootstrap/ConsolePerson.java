package net.officefloor.bootstrap;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.PrintStream;
import java.util.List;

/**
 * {@link Person} in this window, typing their answers.
 */
public class ConsolePerson implements Person {

	/**
	 * Reads what the person types.
	 */
	private final BufferedReader in;

	/**
	 * Where messages for the person are written.
	 */
	private final PrintStream out;

	/**
	 * Instantiate.
	 *
	 * @param in  Reads what the person types.
	 * @param out Where messages for the person are written.
	 */
	public ConsolePerson(BufferedReader in, PrintStream out) {
		this.in = in;
		this.out = out;
	}

	private String readLine() {
		try {
			String line = this.in.readLine();
			return (line == null) ? null : line.trim();
		} catch (IOException ex) {
			return null;
		}
	}

	/*
	 * ================= Person ===================
	 */

	@Override
	public void tell(String text) {
		this.out.println(text);
	}

	@Override
	public boolean approve(String question) {
		while (true) {
			this.out.print(question + " (yes or no) ");
			this.out.flush();
			String answer = this.readLine();
			if (answer == null) {
				return false;
			}
			if (answer.equalsIgnoreCase("yes") || answer.equalsIgnoreCase("y")) {
				return true;
			} else if (answer.equalsIgnoreCase("no") || answer.equalsIgnoreCase("n")) {
				return false;
			}
		}
	}

	@Override
	public int choose(String title, List<Option> options) {
		this.out.println();
		this.out.println(title);
		String heading = "";
		for (int i = 0; i < options.size(); i++) {
			Option option = options.get(i);
			if (!option.heading().equals(heading)) {
				heading = option.heading();
				this.out.println(heading);
			}
			this.out.println("  " + (i + 1) + ". " + option.name()
					+ (option.installed() ? " (already installed)" : "")
					+ (option.selected() ? " (currently selected)" : ""));
			if (!option.description().isBlank()) {
				this.out.println("     " + option.description());
			}
		}
		while (true) {
			this.out.print("Type the number of your choice: ");
			this.out.flush();
			String answer = this.readLine();
			if (answer == null) {
				return -1;
			}
			try {
				int choice = Integer.parseInt(answer);
				if ((choice >= 1) && (choice <= options.size())) {
					return choice - 1;
				}
			} catch (NumberFormatException ex) {
				// Ask again
			}
		}
	}

}
