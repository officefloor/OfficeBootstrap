package app;

import net.officefloor.cloud.authentication.CognitoHttpSecurity;
import net.officefloor.cloud.database.DatabaseDataSourceManagedObjectSource;
import net.officefloor.cloud.database.DatabaseJpaManagedObjectSource;
import net.officefloor.cloud.dynamodb.KeyValueStoreManagedObjectSource;
import net.officefloor.cloud.secrets.SecretsManagedObjectSource;
import net.officefloor.compile.spi.office.OfficeArchitect;
import net.officefloor.compile.spi.office.OfficeManagedObjectSource;
import net.officefloor.frame.api.source.ServiceContext;
import net.officefloor.frame.internal.structure.ManagedObjectScope;
import net.officefloor.jpa.JpaManagedObjectSource;
import net.officefloor.jpa.JpaManagedObjectSource.DependencyType;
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

		// Keeps the secrets sign in needs, such as its app client's
		office.addOfficeManagedObjectSource("SECRETS", SecretsManagedObjectSource.class.getName())
				.addOfficeManagedObject("SECRETS", ManagedObjectScope.THREAD);

		// Keeps the shop's data, such as its name
		OfficeManagedObjectSource store = office.addOfficeManagedObjectSource("STORE",
				KeyValueStoreManagedObjectSource.class.getName());
		store.addProperty(KeyValueStoreManagedObjectSource.PROPERTY_TABLE, "data");
		store.addOfficeManagedObject("STORE", ManagedObjectScope.THREAD);

		// Keeps the shop's products, in a database of the application's own
		OfficeManagedObjectSource dataSource = office.addOfficeManagedObjectSource("DATA_SOURCE",
				DatabaseDataSourceManagedObjectSource.class.getName());
		dataSource.addOfficeManagedObject("DATA_SOURCE", ManagedObjectScope.THREAD);

		// JPA on the database, giving steps an EntityManager
		OfficeManagedObjectSource jpa = office.addOfficeManagedObjectSource("JPA",
				DatabaseJpaManagedObjectSource.class.getName());
		jpa.addProperty(JpaManagedObjectSource.PROPERTY_PERSISTENCE_UNIT, "app");
		jpa.addProperty(JpaManagedObjectSource.PROPERTY_DEPENDENCY_TYPE, DependencyType.datasource.name());
		jpa.addOfficeManagedObject("JPA", ManagedObjectScope.THREAD);

		// Signs people in, with a session held on the server
		CognitoHttpSecurity.addCognitoSecurity("SIGN_IN", context.getHttpSecurityArchitect(), office, (signIn) -> {
		});

		// The sign in endpoints, under /api/auth
		CognitoHttpSecurity.addLoginEndpoints("/api/auth", context.getWebArchitect(), office);
	}

}
