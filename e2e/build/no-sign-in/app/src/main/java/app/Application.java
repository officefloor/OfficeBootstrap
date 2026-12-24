package app;

import net.officefloor.cloud.dynamodb.KeyValueStoreManagedObjectSource;
import net.officefloor.compile.spi.office.OfficeArchitect;
import net.officefloor.compile.spi.office.OfficeManagedObjectSource;
import net.officefloor.frame.api.source.ServiceContext;
import net.officefloor.frame.internal.structure.ManagedObjectScope;
import net.officefloor.woof.WoofContext;
import net.officefloor.woof.WoofExtensionService;
import net.officefloor.woof.WoofExtensionServiceFactory;

/**
 * <p>
 * The application's back end, run on AWS Lambda behind CloudFront.
 * <p>
 * Each API path is configured in YAML, one file for each path and method in
 * <code>src/main/resources/officefloor/rest</code>, such as
 * <code>api/greeting.GET.yml</code> for <code>GET /api/greeting</code>.
 * <p>
 * Each part the application uses, such as sign in or a database, comes from
 * OfficeCloud and is added here. Each describes its own infrastructure while
 * OfficeFloor compiles, so the same application runs locally against AWS
 * Emulator and for real in AWS.
 */
public class Application implements WoofExtensionServiceFactory, WoofExtensionService {

	@Override
	public WoofExtensionService createService(ServiceContext context) throws Throwable {
		return this;
	}

	@Override
	public void extend(WoofContext context) throws Exception {
		OfficeArchitect office = context.getOfficeArchitect();

		// Keeps the shop's data, such as its name
		OfficeManagedObjectSource store = office.addOfficeManagedObjectSource("STORE",
				KeyValueStoreManagedObjectSource.class.getName());
		store.addProperty(KeyValueStoreManagedObjectSource.PROPERTY_TABLE, "data");
		store.addOfficeManagedObject("STORE", ManagedObjectScope.THREAD);
	}

}
