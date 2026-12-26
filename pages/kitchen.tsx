import EmptyState from '@components/empty-state';
import AddItem from '@components/inventory/add-item';
import ItemList from '@components/inventory/item-list';
import InventoryPhotos from '@components/inventory/photos';
import Layout, { MainContent } from '@components/layout';
import Message from '@components/message';
import PageHeading from '@components/page-heading';
import EmptyBasketIllustration from '@components/svg/empty-basket';
import useInventory from '@hooks/use-inventory';

const Kitchen = () => {
  const { items, error } = useInventory();

  return (
    <Layout pageTitle="Your Kitchen">
      <MainContent>
        <PageHeading subheading="What you have in your fridge, freezer and cupboards.">Your Kitchen</PageHeading>
        {!items && error && (
          <Message status="error" message="Your kitchen didn’t load" details="Please reload the page to try again." />
        )}
        {items && (
          <>
            <InventoryPhotos />
            <AddItem />
            <ItemList />
            {!items.length && (
              <EmptyState compact illustration={EmptyBasketIllustration} illustrationLabel="An empty basket" title="Nothing here yet">
                Photograph your fridge and cupboards, or type in what you have.
              </EmptyState>
            )}
          </>
        )}
      </MainContent>
    </Layout>
  );
};

export default Kitchen;
