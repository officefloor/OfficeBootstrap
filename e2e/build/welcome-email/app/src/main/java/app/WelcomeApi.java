package app;

import net.officefloor.cloud.email.Email;
import net.officefloor.cloud.email.EmailException;
import net.officefloor.cloud.email.EmailSender;

/**
 * Emails a welcome. Its script must never run where the person reads it.
 */
public class WelcomeApi {

	public void send(EmailSender sender) throws EmailException {
		sender.send(Email.builder().to("bob@elsewhere.example").subject("Welcome to the shop").text("Hello Bob")
				.html("<h1 style=\"color: green\">Hello Bob</h1><p id=\"ran\">Nothing ran</p>"
						+ "<script>document.getElementById('ran').textContent = 'It ran'</script>")
				.build());
	}

}
