import os

# Folder project akan dibuat di folder tempat file ini dijalankan
base_dir = "./hotel-reservation-system"

# Struktur folder
structure = {
    "backend": [
        "src",
        "src/config",
        "src/controllers",
        "src/middleware",
        "src/models",
        "src/routes",
        "src/services",
        "src/utils"
    ],
    "frontend": [
        "css",
        "js",
        "pages"
    ],
    "docker": [],
    "config": [
        "apisix",
        "fortress",
        "skywalking",
        "hertzbeat"
    ],
    "docs": [],
    "database": []
}

# Membuat folder
for main_dir, sub_dirs in structure.items():
    if not sub_dirs:
        os.makedirs(os.path.join(base_dir, main_dir), exist_ok=True)
    else:
        for sub_dir in sub_dirs:
            os.makedirs(
                os.path.join(base_dir, main_dir, sub_dir),
                exist_ok=True
            )

print("\nDirectory structure created successfully!\n")

# Menampilkan hasil struktur folder
for root, dirs, files in os.walk(base_dir):
    level = root.replace(base_dir, "").count(os.sep)
    indent = " " * 4 * level
    print(f"{indent}{os.path.basename(root)}/")