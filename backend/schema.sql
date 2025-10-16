CREATE TABLE IF NOT EXISTS submissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    author_wallet TEXT NOT NULL,
    title TEXT NOT NULL,
    abstract TEXT NOT NULL,
    filename TEXT NOT NULL,
    filepath TEXT NOT NULL,
    offer_price REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'submitted',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
