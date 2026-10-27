"""Member A: search, product details and first-page sorting (nine scenarios)."""

from collections import Counter
from functools import partial
import re
from urllib.parse import parse_qs, urlparse

from common import (Case, TIMEOUT, PRODUCT_ADD, PRODUCT_HEADING, PRODUCT_ID_FIELD,
                    PRODUCT_METADATA, PRODUCT_PRICE, click, current_price, fill,
                    open_route, require, visible, wait_page)

CARDS = "#product-search #content .product-thumb"
SORT = "#product-search #input-sort"
PRODUCT_LINK = ".caption h4 a"
PAGINATION = "#product-search #content .col-sm-6.text-right"
MISSING_PRODUCT_MESSAGES = '#content > p'


def search(driver, keyword, expect_matches=True):
    """F1: submit the search form and check both positive and empty outcomes."""
    from selenium.webdriver.common.by import By
    from selenium.webdriver.support import expected_conditions as EC
    from selenium.webdriver.support.ui import WebDriverWait
    open_route(driver, "product/search")
    old_input = visible(driver, "#input-search")
    fill(driver, "#input-search", keyword)
    click(driver, "#button-search")
    WebDriverWait(driver, TIMEOUT).until(EC.staleness_of(old_input))
    wait_page(driver, "#product-search")
    shown_keyword = visible(driver, "#input-search").get_attribute("value")
    cards = [c for c in driver.find_elements(By.CSS_SELECTOR, CARDS)
             if c.is_displayed()]
    names = [c.find_element(By.CSS_SELECTOR, PRODUCT_LINK).text.strip()
             for c in cards]
    main_text = visible(driver, "#product-search").text
    no_products = "There is no product that matches the search criteria." in main_text
    actual = {"keyword": shown_keyword, "product_count": len(cards),
              "product_names": names, "no_products_message": no_products}
    require(shown_keyword == keyword, f"Search input was not retained: {actual}", actual)
    if expect_matches:
        require(names, f"Expected at least one matching product: {actual}", actual)
        require(all(keyword.casefold() in name.casefold() for name in names), f"A result title does not contain the search term: {actual}", actual)
        require(not no_products, f"Conflicting no-results message: {actual}", actual)
    else:
        require(not cards, f"Unexpected products for the unique search term: {actual}", actual)
        require(no_products, f"No explicit no-products message: {actual}", actual)
    return actual


def product_details(driver, product_id, expected_name):
    """F2: inspect the standard OpenCart product information and controls.

    The future Selenium runner can read its own hidden control value. CUA's
    saved HTML redacts hidden values, so captured-DOM checks do not assess it.
    """
    from selenium.webdriver.common.by import By
    open_route(driver, f'product/product&product_id={product_id}')
    wait_page(driver, '#product-product #content')
    name = visible(driver, PRODUCT_HEADING).text.strip()
    price = current_price(visible(driver, PRODUCT_PRICE).text)
    details = [li.text.strip() for li in driver.find_elements(
        By.CSS_SELECTOR, PRODUCT_METADATA) if li.is_displayed()]
    code = next((line.partition(':')[2].strip() for line in details
                 if line.startswith('Product Code:')), '')
    availability = next((line.partition(':')[2].strip() for line in details
                         if line.startswith('Availability:')), '')
    buttons = [button for button in driver.find_elements(
        By.CSS_SELECTOR, PRODUCT_ADD) if button.is_displayed()]
    form_ids = [e.get_attribute('value') for e in driver.find_elements(
        By.CSS_SELECTOR, PRODUCT_ID_FIELD)]
    page_ids = parse_qs(urlparse(driver.current_url).query).get('product_id', [])
    actual = {'product_id': product_id, 'requested_page_product_ids': page_ids,
              'form_product_ids': form_ids, 'name': name, 'unit_price': str(price),
              'product_code': code, 'availability': availability,
              'add_to_cart_visible': bool(buttons),
              'add_to_cart_labels': [button.text.strip() for button in buttons],
              'add_to_cart_enabled': [button.is_enabled() for button in buttons]}
    require(name == expected_name, 'Wrong product name', actual)
    require(page_ids == [str(product_id)], 'Displayed product URL differs from requested ID', actual)
    require(form_ids == [str(product_id)], 'Product control identity differs from requested ID', actual)
    require(any(button.is_enabled() for button in buttons), 'No enabled Add to Cart control', actual)
    require(price > 0, 'Expected a positive displayed current price', actual)
    require(code, 'Product code is missing or empty', actual)
    require(availability, 'Availability is missing or empty', actual)
    require(buttons and any(button.text.strip().casefold() == 'add to cart' for button in buttons),
            'Primary Add to Cart control is missing', actual)
    return actual


def assert_missing_product(actual):
    """Require a separate body message as well as an accurate error heading."""
    message = actual['body_message'].casefold()
    actual['not_found_message'] = ('not found' in message or 'cannot be found' in message)
    require(actual['not_found_message'], 'No separate product-not-found body message was displayed', actual)
    require(actual['visible_primary_purchase_controls'] == 0,
            'Invalid product still offers purchase controls', actual)
    heading = actual['heading'].casefold()
    require('not found' in heading or 'cannot be found' in heading,
            'Misleading main error heading', actual)


def missing_product(driver):
    """F2 negative: independently inspect error heading, body and controls."""
    from selenium.webdriver.common.by import By
    open_route(driver, 'product/product&product_id=99999999')
    wait_page(driver)
    content = visible(driver, '#content')
    heading = content.find_element(By.CSS_SELECTOR, 'h1').text.strip()
    # Do not count the h1, document title or breadcrumb as a body message.
    messages = [e.text.strip() for e in driver.find_elements(
        By.CSS_SELECTOR, MISSING_PRODUCT_MESSAGES) if e.is_displayed()]
    controls = [e for e in content.find_elements(
        By.CSS_SELECTOR, "#button-cart, #button-buynow, input[name='quantity']")
        if e.is_displayed()]
    actual = {'product_id': '99999999', 'heading': heading,
              'body_messages': messages, 'body_message': '\n'.join(messages),
              'visible_primary_purchase_controls': len(controls)}
    assert_missing_product(actual)
    return actual


def card_price(card):
    """OpenCart ordinary cards have a direct price plus an Ex Tax span."""
    from selenium.webdriver.common.by import By
    sale = [e for e in card.find_elements(By.CSS_SELECTOR, '.price .price-new') if e.is_displayed()]
    price = sale[0] if sale else card.find_element(By.CSS_SELECTOR, '.price')
    return current_price(price.text)


def result_snapshot(driver):
    """Read current prices and product IDs without assuming a result count."""
    from selenium.webdriver.common.by import By
    products = []
    for card in driver.find_elements(By.CSS_SELECTOR, CARDS):
        if not card.is_displayed():
            continue
        link = card.find_element(By.CSS_SELECTOR, PRODUCT_LINK)
        products.append({
            'product_id': parse_qs(urlparse(link.get_attribute('href')).query).get('product_id', [''])[0],
            'name': link.text.strip(),
            'unit_price': str(card_price(card))})
    pagination = [e.text.strip() for e in driver.find_elements(
        By.CSS_SELECTOR, PAGINATION) if e.is_displayed()]
    page_range = None
    for text in pagination:
        match = re.search(r'Showing\s+(\d+)\s+to\s+(\d+)\s+of\s+(\d+)', text)
        if match:
            page_range = [int(v) for v in match.groups()]
            break
    return {'products': products, 'pagination': pagination, 'page_range': page_range}


def assert_same_products(before, after, actual):
    """Compare ID multisets only if both pages explicitly contain all results.

    A first-page membership comparison across a multi-page sort is invalid:
    changing order can legitimately change which products appear on page one.
    """
    def is_complete(snapshot):
        bounds = snapshot['page_range']
        return bool(bounds and bounds[0] == 1 and bounds[1] == bounds[2]
                    and len(snapshot['products']) == bounds[2])
    if not (is_complete(before) and is_complete(after)):
        actual['product_set_check'] = 'NOT_CHECKED: pagination does not prove that both snapshots contain all results'
        return
    before_ids = [p['product_id'] for p in before['products']]
    after_ids = [p['product_id'] for p in after['products']]
    actual['product_set_check'] = 'CHECKED: complete-result product ID multiset'
    require(all(before_ids + after_ids), 'A product link has no product ID', actual)
    require(Counter(before_ids) == Counter(after_ids), 'Sorting changed the complete product ID multiset', actual)
    # ID, title and displayed price should remain paired when only order changes.
    before_records = Counter(tuple(sorted(p.items())) for p in before['products'])
    after_records = Counter(tuple(sorted(p.items())) for p in after['products'])
    require(before_records == after_records, 'Sorting changed product identity, title or current price', actual)


def sorting(driver, label, field, descending=False):
    """F3: verify ordering and preserve identity/price pairs for complete results."""
    from decimal import Decimal
    from selenium.webdriver.support import expected_conditions as EC
    from selenium.webdriver.support.ui import Select, WebDriverWait
    open_route(driver, 'product/search&search=a&limit=100')
    before = result_snapshot(driver)
    old_select = visible(driver, SORT)
    Select(old_select).select_by_visible_text(label)
    WebDriverWait(driver, TIMEOUT).until(EC.staleness_of(old_select))
    wait_page(driver, '#product-search')
    selected = Select(visible(driver, SORT)).first_selected_option.text.strip()
    after = result_snapshot(driver)
    names = [p['name'] for p in after['products']]
    prices = [Decimal(p['unit_price']) for p in after['products']]
    values = prices if field == 'price' else [name.casefold() for name in names]
    actual = {'search': 'a', 'page_limit': 100, 'selected_sort': selected,
              'before_sort': before, 'after_sort': after,
              'product_names': names, 'displayed_prices': [str(p) for p in prices],
              'checked_values': [str(v) for v in values],
              'product_count': len(values), 'distinct_values': len(set(values)),
              'scope': 'ordering of displayed first-page results; identity preservation only when complete-result pagination is proven',
              'pagination': after['pagination']}
    require(selected == label, 'Requested sorting option was not retained', actual)
    require(len(values) >= 2, 'Insufficient products to establish ordering', actual)
    require(len(set(values)) >= 2, 'Only equal values; sorting is unproven', actual)
    require(all(names), 'A displayed product title is empty', actual)
    require(values == sorted(values, reverse=descending), 'Incorrect sort order', actual)
    assert_same_products(before, after, actual)
    return actual


CASES = [
    Case(id="TC01-S1", function_id="F1", member="A", title="Search for iPhone",
         inputs="Search keyword: iPhone",
         expected="At least one result; every displayed product name contains iPhone; no empty-results message.",
         steps=["Open the search page.", "Enter iPhone in Search Criteria and click Search.",
                "Check the retained keyword and all displayed result titles."],
         run=partial(search, keyword="iPhone")),
    Case(id="TC01-S2", function_id="F1", member="A", title="Search for MacBook",
         inputs="Search keyword: MacBook",
         expected="At least one result; every displayed product name contains MacBook; no empty-results message.",
         steps=["Open the search page.", "Enter MacBook in Search Criteria and click Search.",
                "Check the retained keyword and all displayed result titles."],
         run=partial(search, keyword="MacBook")),
    Case(id="TC01-S3", function_id="F1", member="A", title="Search for a nonexistent product",
         inputs="Search keyword: zzzz_assignment3_no_match_20261016",
         expected="No product cards and an explicit message that no product matches the search criteria.",
         steps=["Open the search page.", "Enter the unique nonexistent keyword and click Search.",
                "Check that there are zero product cards and the no-products message is visible."],
         run=partial(search, keyword="zzzz_assignment3_no_match_20261016", expect_matches=False)),
    Case(id="TC02-S1", function_id="F2", member="A", title="View iPhone product details",
         inputs="Product ID: 40; expected product name: iPhone",
         expected="iPhone heading, positive unit price, nonempty product code and availability, matching page-control product ID, and a visible enabled Add to Cart.",
         steps=["Open product ID 40.", "Read the product heading, current price, code and availability.",
                "Check that the primary Add to Cart button is visible."],
         run=partial(product_details, product_id="40", expected_name="iPhone")),
    Case(id="TC02-S2", function_id="F2", member="A", title="View iMac product details",
         inputs="Product ID: 41; expected product name: iMac",
         expected="iMac heading, positive unit price, nonempty product code and availability, matching page-control product ID, and a visible enabled Add to Cart.",
         steps=["Open product ID 41.", "Read the product heading, current price, code and availability.",
                "Check that the primary Add to Cart button is visible."],
         run=partial(product_details, product_id="41", expected_name="iMac")),
    Case(id="TC02-S3", function_id="F2", member="A", title="Open an invalid product ID",
         inputs="Product ID: 99999999",
         expected="A product-not-found main heading and message, with no visible primary Add to Cart, Buy Now or quantity control.",
         steps=["Open the product route with ID 99999999.", "Read the main error heading and message.",
                "Check that primary purchase controls are absent."],
         run=missing_product),
    Case(id="TC03-S1", function_id="F3", member="A", title="Sort prices from low to high",
         inputs="Search: a; page limit: 100; Sort By: Price (Low > High)",
         expected="Selected label is retained; all first-page displayed prices are nondecreasing, with at least two distinct values; complete-result product IDs and ID/name/price pairs are preserved when pagination proves full coverage.",
         steps=["Open search results for a with page limit 100.", "Select Price (Low > High) using the visible dropdown.",
                "Check the selected label and every displayed first-page current price."],
         run=partial(sorting, label="Price (Low > High)", field="price")),
    Case(id="TC03-S2", function_id="F3", member="A", title="Sort prices from high to low",
         inputs="Search: a; page limit: 100; Sort By: Price (High > Low)",
         expected="Selected label is retained; all first-page displayed prices are nonincreasing, with at least two distinct values; complete-result product IDs and ID/name/price pairs are preserved when pagination proves full coverage.",
         steps=["Open search results for a with page limit 100.", "Select Price (High > Low) using the visible dropdown.",
                "Check the selected label and every displayed first-page current price."],
         run=partial(sorting, label="Price (High > Low)", field="price", descending=True)),
    Case(id="TC03-S3", function_id="F3", member="A", title="Sort product names alphabetically",
         inputs="Search: a; page limit: 100; Sort By: Name (A - Z)",
         expected="Selected label is retained; all first-page displayed names are in case-insensitive A-Z order, with at least two distinct names; complete-result product IDs and ID/name/price pairs are preserved when pagination proves full coverage.",
         steps=["Open search results for a with page limit 100.", "Select Name (A - Z) using the visible dropdown.",
                "Check the selected label and every displayed first-page product name."],
         run=partial(sorting, label="Name (A - Z)", field="name")),
]
