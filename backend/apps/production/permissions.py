PERMISSIONS = [
    ("work_order.release", "Release work orders"),
    ("production.machines", "View machine detail"),
    ("production.cost", "View production costs"),
]

PERMISSIONS += [
    (code, label)
    for code, label in [
        ("production.view", "View production"),
        ("production.masters.edit", "Maintain production masters"),
        ("bom.edit", "Edit bills of materials"),
        ("bom.activate", "Activate bills of materials"),
        ("routing.edit", "Edit routings"),
        ("routing.activate", "Activate routings"),
        ("production_request.create", "Create production requests"),
        ("production_request.cancel", "Cancel production requests"),
        ("production.plan", "Plan production"),
        ("work_order.release_short", "Release with shortages"),
        ("work_order.hold", "Hold work orders"),
        ("work_order.close", "Close work orders"),
        ("job_card.execute", "Execute job cards"),
        ("material.request", "Request materials"),
        ("material.issue", "Issue materials"),
        ("material.over_issue", "Over-issue materials"),
        ("material.return", "Return materials"),
        ("output.record", "Record production output"),
        ("qc.inspect", "Inspect quality"),
        ("qc.override", "Override quality decision"),
    ]
]
