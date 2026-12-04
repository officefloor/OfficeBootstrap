package shop;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;

/**
 * Tests the {@link Welcome}.
 */
public class WelcomeTest {

	@Test
	public void welcomesTheCustomer() {
		assertEquals("Welcome to the shop, Sam.", Welcome.message("Sam"));
	}

}
