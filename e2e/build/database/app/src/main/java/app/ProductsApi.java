package app;

import java.util.List;

import jakarta.persistence.EntityManager;
import net.officefloor.web.ObjectResponse;

/**
 * Lists the products the shop sells.
 */
public class ProductsApi {

	public void list(EntityManager entityManager, ObjectResponse<List<Product>> response) {
		response.send(entityManager.createQuery("SELECT p FROM Product p ORDER BY p.name", Product.class)
				.setMaxResults(50).getResultList());
	}

}
