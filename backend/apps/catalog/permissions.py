PERMISSIONS = [("masters.edit", "Manage item and material masters")]

PERMISSIONS += [
    (f"catalog.{model}.{action}", f"{action.title()} {model}")
    for model in [
        "itemtype",
        "materialtype",
        "storagecondition",
        "unitofmeasure",
        "uomconversion",
        "item",
    ]
    for action in ("view", "add", "change", "delete")
]
