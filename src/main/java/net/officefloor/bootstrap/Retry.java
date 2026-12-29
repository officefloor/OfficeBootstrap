package net.officefloor.bootstrap;

import java.io.IOException;
import java.net.ConnectException;
import java.net.http.HttpConnectTimeoutException;
import java.net.http.HttpTimeoutException;
import java.time.Duration;
import java.util.List;
import java.util.function.Predicate;

/**
 * Tries reading from an address again when what went wrong is likely to pass,
 * such as a server briefly unavailable, so the person is not asked to fix it.
 */
final class Retry {

	/**
	 * Waits before each further try, so up to three more.
	 */
	static final List<Duration> WAITS = List.of(Duration.ofSeconds(2), Duration.ofSeconds(5), Duration.ofSeconds(10));

	/**
	 * Address answered with other than the file.
	 */
	static final class AnswerException extends IOException {

		private static final long serialVersionUID = 1L;

		/**
		 * Status answered.
		 */
		private final int status;

		/**
		 * Instantiate.
		 *
		 * @param url    Address.
		 * @param status Status answered.
		 */
		AnswerException(String url, int status) {
			super(url + " answered " + status);
			this.status = status;
		}
	}

	/**
	 * One try.
	 *
	 * @param <T> Type of what is read.
	 * @param <E> Type of failure never tried again.
	 */
	@FunctionalInterface
	interface Attempt<T, E extends Exception> {

		/**
		 * Tries once.
		 *
		 * @return What is read.
		 * @throws IOException          If not read.
		 * @throws E                    If not read, and never tried again.
		 * @throws InterruptedException If interrupted.
		 */
		T run() throws IOException, E, InterruptedException;
	}

	/**
	 * Tries until read, or what went wrong is not likely to pass, or every try is
	 * used.
	 *
	 * @param <T>       Type of what is read.
	 * @param <E>       Type of failure never tried again.
	 * @param waits     Wait before each further try.
	 * @param isPassing Whether a failure is likely to pass.
	 * @param attempt   {@link Attempt}.
	 * @return What is read.
	 * @throws IOException          Failure of the last try.
	 * @throws E                    If not read, and never tried again.
	 * @throws InterruptedException If interrupted.
	 */
	static <T, E extends Exception> T run(List<Duration> waits, Predicate<IOException> isPassing, Attempt<T, E> attempt)
			throws IOException, E, InterruptedException {
		for (Duration wait : waits) {
			try {
				return attempt.run();
			} catch (IOException ex) {
				if (!isPassing.test(ex)) {
					throw ex;
				}
			}
			Thread.sleep(wait);
		}
		return attempt.run();
	}

	/**
	 * Indicates whether a failure is likely to pass: the connection failed or was
	 * dropped, or the server said it is busy or unavailable. A server that took the
	 * request and never answered has already been waited for.
	 *
	 * @param failure Failure.
	 * @return <code>true</code> if likely to pass.
	 */
	static boolean isPassing(IOException failure) {
		if (failure instanceof AnswerException answer) {
			return (answer.status >= 500) || (answer.status == 429) || (answer.status == 408);
		}
		return !(failure instanceof HttpTimeoutException) || (failure instanceof HttpConnectTimeoutException);
	}

	/**
	 * As {@link #isPassing(IOException)}, once connected. Not connected at all is
	 * most likely no internet, so a copy kept from before is used without a wait.
	 *
	 * @param failure Failure.
	 * @return <code>true</code> if likely to pass.
	 */
	static boolean isPassingConnected(IOException failure) {
		return isPassing(failure) && !(failure instanceof ConnectException)
				&& !(failure instanceof HttpConnectTimeoutException);
	}

	/**
	 * All access via static methods.
	 */
	private Retry() {
	}

}
