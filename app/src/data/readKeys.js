export const CATALOG_KEY = 'catalog'
export const STANDINGS_KEY = 'canteen-standings'
export const MY_VOTE_KEY = 'my-vote'
export const COMPOSER_MENU_KEY = 'composer-menu'
export const PLATES_TODAY_KEY = 'plates-today'
export const CANTEEN_GALLERY_KEY = 'canteen-gallery'
export const HOME_GALLERY_KEY = 'home-canteen-photos'

export const POST_READS = ['feed', 'own-profile', 'public-profile', 'post', 'canteen-posts', 'food-posts']
export const FOOD_READS = [...POST_READS, CATALOG_KEY, 'canteen', 'food-details', COMPOSER_MENU_KEY]
export const PLATE_READS = [...POST_READS, CATALOG_KEY, 'canteen', 'food-details', PLATES_TODAY_KEY, 'top-foodies']
export const VOTE_READS = [CATALOG_KEY, STANDINGS_KEY, MY_VOTE_KEY, 'canteen-record', 'canteen', 'food-details', 'own-profile']
export const CANTEEN_READS = [CATALOG_KEY, STANDINGS_KEY, 'canteen-record', 'canteen', 'food-details', COMPOSER_MENU_KEY, 'own-profile']
export const GALLERY_READS = [CATALOG_KEY, STANDINGS_KEY, 'canteen-record', 'canteen', 'food-details', 'canteen-photos', CANTEEN_GALLERY_KEY, HOME_GALLERY_KEY, 'canteen-manage-photos', 'admin-canteen-photos']
export const PROFILE_READS = [...POST_READS, ...GALLERY_READS, 'people', 'top-foodies', 'profile-follows', 'notifications', 'notification-unread']
export const CANTEEN_REMOVAL_READS = [...FOOD_READS, ...PLATE_READS, ...GALLERY_READS, ...VOTE_READS, 'canteen-pins']
