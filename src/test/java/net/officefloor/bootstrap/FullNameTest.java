package net.officefloor.bootstrap;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import org.junit.jupiter.api.Test;

import net.officefloor.bootstrap.CommandRunner.Result;

/**
 * Tests the {@link FullName} of the person running the program, read from each
 * system.
 */
public class FullNameTest {

	@Test
	public void linux() {
		FakeComputer computer = new FakeComputer().answer("getent passwd jsmith",
				() -> Result.success("jsmith:x:1000:1000:Jo Smith,Room 4,,:/home/jsmith:/bin/bash\n"));
		assertEquals("Jo Smith", FullName.read(computer, "Linux", "jsmith"));
	}

	@Test
	public void mac() {
		FakeComputer computer = new FakeComputer().answer("id -F", () -> Result.success("Jo Smith\n"));
		assertEquals("Jo Smith", FullName.read(computer, "Mac OS X", "jsmith"));
	}

	@Test
	public void windows() {
		FakeComputer computer = new FakeComputer().answer("powershell", () -> Result.success("Jo Smith\r\n"));
		assertEquals("Jo Smith", FullName.read(computer, "Windows 11", "jsmith"));
	}

	@Test
	public void loginWhenNoName() {
		// A Linux account with no name given
		assertEquals("jsmith", FullName.read(
				new FakeComputer().answer("getent", () -> Result.success("jsmith:x:1000:1000::/home/jsmith:/bin/sh")),
				"Linux", "jsmith"));

		// A Windows account signed in with a Microsoft account has no local name
		assertEquals("jsmith",
				FullName.read(new FakeComputer().answer("powershell", () -> Result.success("\r\n")), "Windows 11",
						"jsmith"));

		// The system could not say
		assertEquals("jsmith", FullName.read(new FakeComputer(), "Mac OS X", "jsmith"));
	}

	@Test
	public void keepsOnlyPlainText() {
		assertEquals("jsmith", FullName.clean("Jo\u0007Smith", "jsmith"));
		assertEquals("jsmith", FullName.clean("J".repeat(101), "jsmith"));
		assertEquals("José O'Brien", FullName.clean("  José O'Brien ", "jsmith"));
		assertNull(FullName.fromPasswd("not a passwd line"));
	}

}
