import unreal
src = 'C:/Crazy Games 2a/tools/ue/'
names = ['player_mech', 'boss_mech', 'scout_mech', 'hover_tank', 'ruin_building', 'factory_ruin', 'mech_wreck', 'tank_wreck', 'container']
tools = unreal.AssetToolsHelpers.get_asset_tools()
tasks = []
for n in names:
    dest = '/Game/IronWolf/' + n
    if unreal.EditorAssetLibrary.does_directory_exist(dest) and unreal.EditorAssetLibrary.list_assets(dest):
        continue
    t = unreal.AssetImportTask()
    t.filename = src + n + '.glb'
    t.destination_path = dest
    t.automated = True
    t.save = True
    t.replace_existing = True
    tasks.append(t)
tools.import_asset_tasks(tasks)
for n in names:
    assets = unreal.EditorAssetLibrary.list_assets('/Game/IronWolf/' + n, recursive=True)
    kinds = {}
    for a in assets:
        d = unreal.EditorAssetLibrary.find_asset_data(a)
        k = str(d.asset_class_path.asset_name)
        kinds[k] = kinds.get(k, 0) + 1
    print(n, kinds)
