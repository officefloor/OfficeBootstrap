package net.officefloor.bootstrap;

import java.util.HashSet;
import java.util.Set;
import java.util.function.Consumer;

/**
 * Reads how far through pulling an image is, from the lines the container engine
 * writes. An image is many parts, each downloaded then unpacked.
 */
public class PullProgress implements Consumer<String> {

	/**
	 * {@link Person} told.
	 */
	private final Person person;

	/**
	 * Parts of the image known of.
	 */
	private final Set<String> parts = new HashSet<>();

	/**
	 * Parts downloaded.
	 */
	private final Set<String> downloaded = new HashSet<>();

	/**
	 * Parts unpacked, so ready.
	 */
	private final Set<String> unpacked = new HashSet<>();

	/**
	 * Instantiate.
	 *
	 * @param person {@link Person} told.
	 */
	public PullProgress(Person person) {
		this.person = person;
	}

	/*
	 * ================= Consumer ===================
	 */

	@Override
	public synchronized void accept(String line) {
		int colon = line.indexOf(": ");
		String part = (colon < 0) ? "" : line.substring(0, colon);
		switch ((colon < 0) ? "" : line.substring(colon + 2).trim()) {
		case "Pulling fs layer", "Waiting" -> this.parts.add(part);
		case "Download complete" -> {
			this.parts.add(part);
			this.downloaded.add(part);
		}
		case "Pull complete", "Already exists" -> {
			this.parts.add(part);
			this.downloaded.add(part);
			this.unpacked.add(part);
		}
		default -> {
			// Another engine, or not about a part, so shown as it is until parts are known
			if (this.parts.isEmpty()) {
				this.person.stepProgress(line, 0, 0);
			}
			return;
		}
		}
		this.person.stepProgress(
				"Downloaded " + this.downloaded.size() + " of " + this.parts.size() + " parts, and unpacked "
						+ this.unpacked.size() + ". Some parts are much larger than others.",
				this.downloaded.size() + this.unpacked.size(), 2L * this.parts.size());
	}

}
