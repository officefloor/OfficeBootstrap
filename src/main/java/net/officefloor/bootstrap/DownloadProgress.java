package net.officefloor.bootstrap;

import java.time.Duration;
import java.util.function.LongSupplier;

/**
 * Tells the person how much of a file is downloaded, and about how long is left.
 */
public class DownloadProgress implements Downloader.Progress {

	/**
	 * Time downloading before saying how long is left, as the first moments say
	 * little.
	 */
	private static final long SETTLED = Duration.ofSeconds(5).toNanos();

	/**
	 * {@link Person} told.
	 */
	private final Person person;

	/**
	 * Current time, in nanoseconds.
	 */
	private final LongSupplier clock;

	/**
	 * When this try of the download started.
	 */
	private long started;

	/**
	 * Bytes last downloaded.
	 */
	private long last = Long.MAX_VALUE;

	/**
	 * Instantiate.
	 *
	 * @param person {@link Person} told.
	 * @param clock  Current time, in nanoseconds.
	 */
	public DownloadProgress(Person person, LongSupplier clock) {
		this.person = person;
		this.clock = clock;
	}

	private static String megabytes(long bytes) {
		return ((bytes + 500_000) / 1_000_000) + " MB";
	}

	private static String left(long seconds) {
		if (seconds < 60) {
			return ", less than a minute left";
		}
		long minutes = Math.round(seconds / 60.0);
		return ", about " + minutes + (minutes == 1 ? " minute left" : " minutes left");
	}

	/*
	 * ================= Progress ===================
	 */

	@Override
	public void downloaded(long bytes, long total) {
		long now = this.clock.getAsLong();
		if (bytes < this.last) {
			// The first, or trying again from the start
			this.started = now;
		}
		this.last = bytes;
		if (total <= 0) {
			this.person.stepProgress("Downloaded " + megabytes(bytes), 0, 0);
			return;
		}
		long taken = now - this.started;
		String left = ((taken < SETTLED) || (bytes == 0) || (bytes >= total)) ? ""
				: left((long) (((double) taken / bytes) * (total - bytes) / 1_000_000_000L));
		this.person.stepProgress("Downloaded " + megabytes(bytes) + " of " + megabytes(total) + left, bytes, total);
	}

}
