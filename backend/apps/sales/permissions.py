PERMISSIONS = [
    (code, description)
    for code, description in [
        ("quotation.create", "Create quotations"),
        ("quotation.edit", "Edit quotations"),
        ("quotation.send", "Send quotations"),
        ("quotation.approve", "Approve quotations"),
        ("quotation.convert", "Convert quotations"),
        ("quotation.view_cost", "View quotation costs"),
        ("sales_order.view", "View sales orders"),
        ("sales_order.create", "Create sales orders"),
        ("sales_order.confirm", "Confirm sales orders"),
        ("sales_order.amend", "Amend sales orders"),
        ("sales_order.cancel", "Cancel sales orders"),
        ("sales_order.dispatch", "Dispatch sales orders"),
        ("sales_order.view_cost", "View sales costs"),
        ("sales_order.record_payment", "Record payments"),
        ("sales_order.release_credit_hold", "Release credit holds"),
    ]
]

PERMISSIONS += [
    (f"sales.{model}.{action}", f"{action.title()} {model}")
    for model in [
        "enquirystatus",
        "enquirysource",
        "enquirysector",
        "scopeofwork",
        "jobtype",
        "enquiry",
    ]
    for action in ("view", "add", "change", "delete")
]

PERMISSIONS += [("quotation.view", "View quotations")]
