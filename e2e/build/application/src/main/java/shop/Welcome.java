package shop;

/**
 * Welcomes a customer to the shop.
 */
public class Welcome {

	/**
	 * Obtains the welcome.
	 *
	 * @param customer Name of the customer.
	 * @return Welcome.
	 */
	public static String message(String customer) {
		return "Welcome to the shop, " + customer + ".";
	}

}
