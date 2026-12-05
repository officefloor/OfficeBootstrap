package app;

import net.officefloor.web.ObjectResponse;

/**
 * The application's first endpoint, which its first page shows.
 */
public class GreetingApi {

	/**
	 * Greeting as returned.
	 */
	public static class Greeting {
		public String message;

		public Greeting(String message) {
			this.message = message;
		}
	}

	public void greeting(ObjectResponse<Greeting> response) {
		response.send(new Greeting("Welcome to the shop"));
	}

}
