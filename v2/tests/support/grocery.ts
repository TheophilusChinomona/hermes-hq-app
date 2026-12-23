// A made-up cart with more lines than a store card used to hold.
const line = (title: string, price: number, group: string, more = {}) => ({ title, price, group, qty: 1, ...more })
const usual = Array.from({ length: 22 }, (_, i) => line('Pantry item ' + (i + 1), 6, 'My usual'))
export const groceryArgs = {
  store: 'Example Market',
  currency: 'USD',
  estimated: true,
  pickup: 'Main Street, today 10–11 AM',
  pay_with: 'Visa ending 4242',
  items: [
    line('Black beans', 4.25, 'Taco night', { detail: '15 oz can', backup: 'store brand' }),
    line('Salsa', 12.75, 'Taco night', { detail: '12 oz jar', qty: 3 }),
    line('Tortillas', 4.50, 'Taco night', { detail: 'Pack of 10' }),
    line('Carrots', 8.25, 'Veggie soup', { detail: 'About 2 lb, sold by weight' }),
    ...['Celery', 'Potatoes', 'Barley', 'Parsley', 'Garlic', 'Broth'].map((s) => line(s, 3, 'Veggie soup')),
    ...usual,
  ],
  charges: [
    { label: 'Pickup', amount: 0 },
    { label: 'Estimated tax', amount: 9.6 },
  ],
  total: 189.35,
  note: 'Weighed items and swaps can change the final charge.',
}
