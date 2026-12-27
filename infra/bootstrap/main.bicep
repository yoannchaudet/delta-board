targetScope = 'subscription'

param operatorObjectId string

resource foundation 'Microsoft.Resources/resourceGroups@2024-03-01' = {
  name: 'rg-delta-board-foundation'
  location: deployment().location
}

module backend 'backend.bicep' = {
  name: 'delta-board-backend'
  scope: foundation
  params: {
    operatorObjectId: operatorObjectId
  }
}

output storageAccountName string = backend.outputs.storageAccountName
